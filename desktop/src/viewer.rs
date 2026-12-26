use crate::{
    printers::{Error, Printers},
    samples,
};
use axum::{
    Json, Router,
    body::Bytes,
    extract::{DefaultBodyLimit, Path, Query, Request, State},
    http::{HeaderMap, StatusCode, header},
    middleware::{self, Next},
    response::{
        Html, IntoResponse, Response, Sse,
        sse::{Event, KeepAlive},
    },
    routing::{get, post},
};
use parking_lot::Mutex;
use serde::Deserialize;
use serde_json::{Value, json};
use std::{convert::Infallible, io, sync::Arc};
use tokio::net::TcpListener;

pub type Group = Arc<Mutex<Printers>>;
type Api = Result<Response, Error>;

impl IntoResponse for Error {
    fn into_response(self) -> Response {
        let (status, msg) = match self {
            Self::Missing => (StatusCode::NOT_FOUND, "Printer not found.".to_owned()),
            Self::Invalid(message) => (StatusCode::BAD_REQUEST, message),
            Self::Conflict(message) => (StatusCode::CONFLICT, message),
        };
        (status, Json(json!({"error":msg}))).into_response()
    }
}

#[derive(Deserialize)]
struct Selection {
    #[serde(default = "primary")]
    printer: u32,
    kind: Option<String>,
    width: Option<u16>,
    height: Option<u16>,
}
fn primary() -> u32 {
    1
}

// The page controls local jobs and must not accept commands from another site.
// Sharing is intentionally absent from the HTTP API.
async fn local_only(State(port): State<u16>, request: Request, next: Next) -> Response {
    let headers = request.headers();
    let host = headers
        .get(header::HOST)
        .and_then(|h| h.to_str().ok())
        .unwrap_or_default();
    if (host != format!("127.0.0.1:{port}") && host != format!("localhost:{port}"))
        || headers
            .get(header::ORIGIN)
            .is_some_and(|origin| origin != &format!("http://{host}"))
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    let mut response = next.run(request).await;
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        header::HeaderValue::from_static("no-store"),
    );
    response
}

pub async fn serve(listener: TcpListener, printers: Group) -> io::Result<()> {
    let port = listener.local_addr()?.port();
    let router = Router::new()
        .route(
            "/",
            get(async || Html(include_str!(concat!(env!("OUT_DIR"), "/viewer.html")))),
        )
        .route("/favicon.ico", get(async || StatusCode::NO_CONTENT))
        .route(
            "/api/printers",
            get(list).post(save).patch(save).delete(remove),
        )
        .route("/api/printer", get(info))
        .route("/api/printer/state", get(state).patch(update).put(update))
        .route("/api/receipts", get(history).delete(clear))
        .route("/api/receipts/last", get(last))
        .route("/api/logs", get(logs))
        .route("/api/events", get(events))
        .route("/api/test/{kind}", post(print))
        .layer(DefaultBodyLimit::max(576 / 8 * 4096 + 1))
        .layer(middleware::from_fn_with_state(port, local_only))
        .with_state(printers);
    axum::serve(listener, router).await
}

fn body(bytes: &[u8], limit: usize) -> Result<Value, Error> {
    if bytes.len() > limit {
        return Err(Error::invalid("Body too large"));
    }
    serde_json::from_slice(bytes).map_err(|_| Error::invalid("Invalid JSON body"))
}
fn ok() -> Api {
    Ok(Json(json!({"ok":true})).into_response())
}

async fn list(State(group): State<Group>) -> Json<Value> {
    Json(group.lock().list())
}
async fn info(State(group): State<Group>, Query(q): Query<Selection>) -> Api {
    Ok(Json(group.lock().info(q.printer)?).into_response())
}

async fn save(
    State(group): State<Group>,
    Query(q): Query<Selection>,
    method: axum::http::Method,
    bytes: Bytes,
) -> Api {
    let mut printers = group.lock();
    printers.get(q.printer)?;
    let create = method == axum::http::Method::POST;
    let id = printers.save((!create).then_some(q.printer), body(&bytes, 1024)?)?;
    let status = if create {
        StatusCode::CREATED
    } else {
        StatusCode::OK
    };
    Ok((status, Json(printers.summary(id)?)).into_response())
}
async fn remove(State(group): State<Group>, Query(q): Query<Selection>) -> Api {
    let binding = group.lock().remove(q.printer)?;
    binding.stop().await;
    ok()
}

async fn state(State(group): State<Group>, Query(q): Query<Selection>) -> Api {
    Ok(Json(group.lock().get(q.printer)?.device.data.lock().state).into_response())
}
async fn update(State(group): State<Group>, Query(q): Query<Selection>, bytes: Bytes) -> Api {
    let next = group
        .lock()
        .get(q.printer)?
        .device
        .update(body(&bytes, 65536)?)
        .map_err(Error::Invalid)?;
    Ok(Json(next).into_response())
}
async fn history(State(group): State<Group>, Query(q): Query<Selection>) -> Api {
    Ok(Json(&group.lock().get(q.printer)?.device.data.lock().jobs).into_response())
}
async fn last(State(group): State<Group>, Query(q): Query<Selection>) -> Api {
    let printers = group.lock();
    let data = printers.get(q.printer)?.device.data.lock();
    match data.jobs.front() {
        Some(job) => Ok(Json(job).into_response()),
        None => Ok((StatusCode::NOT_FOUND, Json(Value::Null)).into_response()),
    }
}
async fn clear(State(group): State<Group>, Query(q): Query<Selection>) -> Api {
    group.lock().get(q.printer)?.device.clear();
    ok()
}
async fn logs(State(group): State<Group>, Query(q): Query<Selection>) -> Api {
    Ok(Json(&group.lock().get(q.printer)?.device.data.lock().logs).into_response())
}

async fn print(
    State(group): State<Group>,
    Query(q): Query<Selection>,
    Path(kind): Path<String>,
    headers: HeaderMap,
    bytes: Bytes,
) -> Api {
    let (device, target) = {
        let printers = group.lock();
        let station = printers.get(q.printer)?;
        (station.device.clone(), station.local.tcp)
    };
    let custom;
    let data = match kind.as_str() {
        "receipt" => samples::RECEIPT,
        "label" => samples::LABEL,
        "custom" => {
            if headers
                .get(header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                != Some("application/octet-stream")
            {
                return Err(Error::invalid("Invalid custom print settings."));
            }
            custom = samples::custom(
                q.kind.as_deref().unwrap_or_default(),
                q.width.unwrap_or(0),
                q.height.unwrap_or(0),
                &bytes,
            )
            .map_err(Error::invalid)?;
            &custom
        }
        _ => return Ok(StatusCode::NOT_FOUND.into_response()),
    };
    samples::send(&device, target, data)
        .await
        .map_err(Error::Conflict)?;
    ok()
}

async fn events(State(group): State<Group>, Query(q): Query<Selection>) -> Api {
    let (mut notices, mut changes) = {
        let printers = group.lock();
        (
            printers.get(q.printer)?.device.notices.subscribe(),
            printers.changed.subscribe(),
        )
    };
    let stream = async_stream::stream! {
        yield Ok::<_, Infallible>(Event::default().comment("connected"));
        loop {
            tokio::select! {
                update = notices.recv() => {
                    // Let EventSource reconnect and fetch a fresh snapshot on a lag.
                    let Ok(notice) = update else { break };
                    yield Ok(Event::default().event(notice.name).data(&notice.data));
                }
                changed = changes.changed() => {
                    if changed.is_err() {
                        break;
                    }
                    let summary = group.lock().list();
                    yield Ok(Event::default().event("printers").data(summary.to_string()));
                }
            }
        }
    };
    Ok(Sse::new(stream)
        .keep_alive(KeepAlive::default())
        .into_response())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::TcpStream,
    };

    #[tokio::test]
    async fn viewer_is_local_and_routes_samples_to_the_selected_printer() {
        let printers = Arc::new(Mutex::new(Printers::new(false).unwrap()));
        let listener = TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))
            .await
            .unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(serve(listener, printers));
        let request = async |method: &str, path: &str, headers: &str, body: &str| {
            let mut c = TcpStream::connect(addr).await.unwrap();
            let s = format!(
                "{method} {path} HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n{headers}Content-Length: {}\r\n\r\n{body}",
                body.len()
            );
            c.write_all(s.as_bytes()).await.unwrap();
            let mut r = String::new();
            c.read_to_string(&mut r).await.unwrap();
            let (head, body) = r.split_once("\r\n\r\n").unwrap();
            (
                head.split_whitespace().nth(1).unwrap().to_owned(),
                body.to_owned(),
            )
        };
        assert!(
            request("GET", "/", "", "")
                .await
                .1
                .contains("id=\"manage-printers\"")
        );
        assert_eq!(
            request("GET", "/api/printer", "Origin: http://example.org\r\n", "")
                .await
                .0,
            "403"
        );
        assert_eq!(
            request("POST", "/api/printers", "", r#"{"name":"Packing"}"#)
                .await
                .0,
            "201"
        );
        assert_eq!(
            request("POST", "/api/test/label?printer=2", "", "").await.0,
            "200"
        );
        assert_eq!(request("GET", "/api/receipts", "", "").await.1, "[]");
        let label = request("GET", "/api/receipts/last?printer=2", "", "")
            .await
            .1;
        assert_eq!(serde_json::from_str::<Value>(&label).unwrap()["lfc"], true);
        assert_eq!(
            request(
                "PATCH",
                "/api/printer/state?printer=2",
                "",
                r#"{"paper":"empty"}"#
            )
            .await
            .0,
            "200"
        );
        assert_eq!(
            request("POST", "/api/test/receipt?printer=2", "", "")
                .await
                .0,
            "409"
        );
        assert_eq!(
            request("DELETE", "/api/printers?printer=2", "", "").await.0,
            "200"
        );
        assert_eq!(
            request("GET", "/api/receipts?printer=2", "", "").await.0,
            "404"
        );
        server.abort();
    }
}
