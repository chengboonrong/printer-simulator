# Mac memory benchmark

Printer Simulator 1.2.0 runs the ESC/POS engine and local viewer server inside the Rust application. Version 1.1.0 started a bundled Node.js helper. Both use the same WebKit viewer.

## Version 1.4.0

Version 1.4.0 adds the update check, which contacts GitHub once when the app opens. These are medians from three background launches of the notarized universal app on the same M1 Max Mac. Version 1.3.0 was measured again the same day with the same script.

| Workload | 1.4.0 | 1.3.0, same day | 1.4.0 readings | 1.3.0 readings |
| --- | ---: | ---: | --- | --- |
| 1 printer, idle | 74.6 MB | 73.5 MB | 74.9, 74.1, 74.6 | 74.4, 73.5, 73.4 |
| 3 printers, idle | 74.5 MB | 74.2 MB | 77.7, 74.4, 74.5 | 74.2, 74.0, 77.0 |
| 12 printers, 120 sample jobs | 83.1 MB | 81.8 MB | 83.7, 83.1, 82.1 | 81.8, 82.6, 81.8 |

Version 1.3.0 read higher after 120 jobs than in its own section below, so compare versions only within one table. The large-image workloads were not repeated. The app is **6.74 MB**, down from 7.50 MB, and the ZIP is **2.86 MB**.

## Version 1.3.0

Version 1.3.0 adds native macOS glass and the viewer tour. These are medians from three background launches of the notarized universal app on the same M1 Max Mac, counting the app and its WebKit WebContent, GPU and Networking processes as below.

| Workload | 1.3.0 | Individual readings |
| --- | ---: | --- |
| 1 printer, idle | 75.1 MB | 75.1, 75.5, 75.1 |
| 3 printers, idle | 74.6 MB | 74.3, 74.7, 74.6 |
| 12 printers, 120 sample jobs | 76.1 MB | 75.9, 76.5, 76.1 |

Two macOS helper processes add about 7.8 MB if counted; 1.2.0 starts them too. The large-image workloads were not repeated. The app is **7.50 MB** and the ZIP is **2.84 MB**.

The sections below compare 1.2.0 with 1.1.0.

## Whole-app memory

Each value is the median of three launches of the signed universal app on one Apple M1 Max Mac with 64 GB of memory running macOS 27.3. The viewer stayed on the Counter tab in the background. The figures measure memory after each workload. Startup and animation peaks can be higher.

| Workload | 1.1.0 | 1.2.0 | Reduction |
| --- | ---: | ---: | ---: |
| 1 printer, idle | 98.5 MB | 74.2 MB | 24.3 MB (24.7%) |
| 3 printers, idle | 97.4 MB | 73.0 MB | 24.4 MB (25.1%) |
| 12 printers, 120 sample jobs | 108.3 MB | 74.7 MB | 33.6 MB (31.0%) |
| 2 printers, 100 large images | 242.8 MB | 107.1 MB | 135.7 MB (55.9%) |
| 2 printers, after clearing the image history | 246.8 MB | 77.5 MB | 169.3 MB (68.6%) |

The app bundle shrank from **253.28 MB to 7.28 MB**. The ZIP shrank from **81.71 MB to 2.77 MB**. Sizes use the sum of file lengths and the final ZIP file length. One MB is 1,000,000 bytes.

## Method

1. Unzip each release and open a fresh instance without activating the window. Keep Wi-Fi sharing off. Confirm that the local control API reports a single printer with an empty history.
2. Sample the macOS physical footprint (`proc_pid_rusage`, `ri_phys_footprint`) about every 250 ms. Sum the app, WebKit WebContent, GPU and Networking processes, plus the 1.1.0 printer helper. Exclude the test driver. Use the median of the last six readings in each stage.
3. For the mixed run, measure after four seconds with one printer and three more seconds with three printers. Send one sample per printer, add nine printers and give each its first job. Send nine more rounds to all twelve. Use the receipt sample at odd-numbered stations and the label at even-numbered stations, with up to six concurrent requests. Verify ten jobs at each station. Measure six seconds after the final batch.
4. For the image run, start a fresh instance with two printers. Send 100 distinct one-bit images of 576 × 4,096 dots to the second printer, one at a time through the custom label endpoint. Each 294,912-byte raster cycles through 0 to 255, shifting the start by one byte per job. The viewer stays on the first printer to isolate history storage from full-size image rendering. Check the returned raster against the input. Measure after six seconds. Send ten more jobs, check that the history still holds 100, clear it, verify zero jobs and measure after five seconds.
5. Quit the app and verify that its processes exit before starting the next run.

Both workloads use the Mac app’s local sample API and real loopback TCP print sockets. Larger histories, the **All printers** view, visible animations and different hardware can change the result. WebKit and system allocators can retain memory for reuse after a job is removed.

## Individual readings

Each cell lists three whole-app readings in decimal MB.

| Workload | 1.1.0 | 1.2.0 |
| --- | ---: | ---: |
| 1 printer, idle | 98.6, 98.5, 97.5 | 73.7, 74.3, 74.2 |
| 3 printers, idle | 97.4, 97.7, 96.6 | 72.3, 73.3, 73.0 |
| 12 printers, 120 sample jobs | 108.3, 109.0, 100.8 | 73.9, 74.9, 74.7 |
| 2 printers, 100 large images | 257.1, 236.1, 242.8 | 104.8, 107.1, 107.4 |
| 2 printers, after clearing the image history | 255.1, 242.2, 246.8 | 75.3, 77.5, 77.8 |
