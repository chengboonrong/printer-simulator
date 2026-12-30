use muda::{
    Menu, MenuEvent, MenuItem, PredefinedMenuItem as Standard, Submenu,
    accelerator::{Accelerator, Code, Modifiers},
};
use objc2_app_kit::NSWorkspace;
use printer_simulator::{Engine, network};
use serde_json::{Value, json};
use std::{error::Error, process::Command};
use tao::{
    dpi::LogicalSize,
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy},
    window::{Theme, WindowBuilder},
};
use window_vibrancy::{
    LiquidGlassOptions, NSGlassEffectViewStyle, NSVisualEffectMaterial, apply_liquid_glass,
    apply_vibrancy,
};
use wry::{NewWindowResponse, PageLoadEvent, WebView, WebViewBuilder};

const TITLE: &str = "Printer Simulator";
const DOWNLOAD_PAGE: &str = "https://github.com/chengboonrong/printer-simulator/releases/latest";

#[derive(Debug)]
enum Action {
    PageLoaded,
    Menu(String),
    Network(String),
    Status(Value),
}

fn menu(proxy: EventLoopProxy<Action>) -> muda::Result<Menu> {
    let shortcut = |id: &str, title: &str, code| {
        MenuItem::with_id(
            id,
            title,
            true,
            Some(Accelerator::new(Modifiers::META, code)),
        )
    };
    let app = Submenu::with_items(
        TITLE,
        true,
        &[
            &Standard::about(None, None),
            &MenuItem::with_id("update", "Check for Updates…", true, None),
            &Standard::separator(),
            &shortcut("wifi", "Wi-Fi Settings…", Code::Comma),
            &Standard::separator(),
            &Standard::hide(None),
            &Standard::hide_others(None),
            &Standard::show_all(None),
            &Standard::separator(),
            &Standard::quit(None),
        ],
    )?;
    let printer = Submenu::with_items(
        "Printer",
        true,
        &[
            &MenuItem::with_id("printers", "Manage Printers…", true, None),
            &shortcut("compose", "Custom Print…", Code::KeyN),
            &MenuItem::with_id("receipt", "Print Sample Receipt", true, None),
            &MenuItem::with_id("label", "Print Sample Label", true, None),
            &Standard::separator(),
            &MenuItem::with_id("replay", "Replay or Skip", true, None),
            &MenuItem::with_id("logs", "Show or Hide Logs", true, None),
        ],
    )?;
    let edit = Submenu::with_items(
        "Edit",
        true,
        &[
            &Standard::undo(None),
            &Standard::redo(None),
            &Standard::separator(),
            &Standard::cut(None),
            &Standard::copy(None),
            &Standard::paste(None),
            &Standard::select_all(None),
        ],
    )?;
    let window = Submenu::with_items(
        "Window",
        true,
        &[
            &Standard::minimize(None),
            &Standard::zoom(None),
            &Standard::fullscreen(None),
            &Standard::separator(),
            &Standard::close_window(None),
        ],
    )?;
    let menu = Menu::with_items(&[&app, &printer, &edit, &window])?;
    menu.init_for_nsapp();
    window.set_as_windows_menu_for_nsapp();
    MenuEvent::set_event_handler(Some(move |e: MenuEvent| {
        let _ = proxy.send_event(Action::Menu(e.id.0));
    }));
    Ok(menu)
}

fn display_status(view: &WebView, mut status: Value) {
    let networks: Vec<_> = network::interfaces()
        .iter()
        .map(|i| {
            json!({
                "address": i.address, "name": format!("en{}", i.interface), "mask": i.mask
            })
        })
        .collect();
    status["networks"] = json!(networks);
    let _ = view.evaluate_script(&format!("window.wifiStatus?.({status})"));
}

fn apply_material(window: &tao::window::Window) -> Result<(), window_vibrancy::Error> {
    let options = LiquidGlassOptions::new(NSGlassEffectViewStyle::Regular);
    match apply_liquid_glass(window, options) {
        Ok(()) | Err(window_vibrancy::Error::UnsupportedPlatformVersion(_)) => {}
        Err(error) => return Err(error),
    }
    // Vibrancy samples behind the window only within the content area. Insert it
    // below the glass (or alone before macOS 26) and keep the native title bar.
    apply_vibrancy(window, NSVisualEffectMaterial::Sidebar, None, None)
}

fn main() -> Result<(), Box<dyn Error>> {
    let events = EventLoopBuilder::<Action>::with_user_event().build();
    let window = WindowBuilder::new()
        .with_title(TITLE)
        .with_theme(Some(Theme::Dark))
        .with_inner_size(LogicalSize::new(1150, 780))
        .with_min_inner_size(LogicalSize::new(820, 560))
        .build(&events)?;
    let menu = menu(events.create_proxy())?;
    let builder = WebViewBuilder::new()
        .with_incognito(true)
        .with_new_window_req_handler(|_, _| NewWindowResponse::Deny);
    let status_events = events.create_proxy();
    let (mut engine, view) = match Engine::launch(true, move |status| {
        let _ = status_events.send_event(Action::Status(status));
    }) {
        Ok(engine) => {
            let url = format!("http://{}/", engine.http);
            let allowed = url.clone();
            let proxy = events.create_proxy();
            let page_events = events.create_proxy();
            let view = builder
                .with_transparent(true)
                .with_url(&url)
                .with_on_page_load_handler(move |event, _| {
                    if matches!(event, PageLoadEvent::Finished) {
                        let _ = page_events.send_event(Action::PageLoaded);
                    }
                })
                .with_navigation_handler(move |dest| dest == allowed)
                .with_ipc_handler(move |req| {
                    if req.uri().to_string() != url {
                        return;
                    }
                    if req.body() == "download" {
                        // The page never chooses the address.
                        let _ = Command::new("/usr/bin/open").arg(DOWNLOAD_PAGE).status();
                    } else {
                        let _ = proxy.send_event(Action::Network(req.into_body()));
                    }
                })
                .with_initialization_script(concat!(
                    "window.appVersion = '",
                    env!("CARGO_PKG_VERSION"),
                    "';"
                ))
                .with_initialization_script(include_str!("../window.js"))
                .build(&window)?;
            (Some(engine), view)
        }
        Err(error) => {
            eprintln!("{error}");
            let view = builder
                .with_background_color((34, 36, 40, 255))
                .with_html(
                    "<body style='background:#222428;color:white;font:16px system-ui;padding:40px'>
                     <h2>Could not start the printer</h2>
                     Close this window and reopen the complete Printer Simulator app.
                     Check the app bundle if this continues.</body>",
                )
                .build(&window)?;
            (None, view)
        }
    };
    // Wry replaces the window's content view during build.
    let has_material = engine.is_some() && apply_material(&window).is_ok();
    events.run(move |event, _, flow| {
        let _ = (&window, &menu);
        *flow = ControlFlow::Wait;
        match event {
            Event::UserEvent(Action::PageLoaded)
            | Event::WindowEvent {
                event: WindowEvent::Focused(true),
                ..
            } => {
                let reduce =
                    NSWorkspace::sharedWorkspace().accessibilityDisplayShouldReduceTransparency();
                let _ = view.evaluate_script(&format!(
                    "document.documentElement?.classList.toggle('glass', {})",
                    has_material && !reduce
                ));
            }
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } => *flow = ControlFlow::Exit,
            Event::LoopDestroyed => drop(engine.take()),
            Event::UserEvent(Action::Network(request)) => {
                if let Some(active) = &engine
                    && let Err(error) = active.send(request)
                {
                    display_status(&view, json!({"error":error.to_string()}));
                }
            }
            Event::UserEvent(Action::Menu(id)) => {
                let _ = view.evaluate_script(&format!("window.printerMenu?.({})", json!(id)));
            }
            Event::UserEvent(Action::Status(status)) => display_status(&view, status),
            _ => {}
        }
    });
}
