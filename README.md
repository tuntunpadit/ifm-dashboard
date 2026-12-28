# IFM Trip Monitor

Open index.html in a recent version of Chrome or Edge. The example on first load is generated demo data. The website reads files in the browser. No account or installation is needed. Reloading clears imported trips, manual date changes and review limits. Only the light or dark theme preference is saved.

## Install from Chrome

Open the hosted HTTPS dashboard in Chrome (localhost also works for testing). On Android, choose **⋮ → Add to Home screen → Install**. On desktop, use the install icon in the address bar. When Chrome offers installation, you can also use **Install IFM Trip Monitor** below the dashboard.

Launch IFM from its icon for a standalone window. After the first online load finishes caching, the dashboard works offline. Imported trips still need to be reopened after a reload. Opening the HTML file directly does not support installation.

## Before starting a trip

1. Use the clock button near Import trip to get a current time command. Paste it into the board's PuTTY session at 115200 baud and press Enter. Check the clock after a power loss. If using TIME.TXT instead, copy it to the card root before powering up. The clock starts at the saved download time.
2. Start with B1 or G. Keep the package upright and still for the first three seconds so the logger can establish its tilt reference.
3. Stop with B1 or X. Wait for the files-closed message before removing the card.

## View a trip

Choose Import trip and then Choose folder. Select one TRIP folder, or a parent directory to compare trips. On a phone, use Choose files and select the files from one trip in a single selection. If the browser calls this an upload, it is asking for access to read the selected files. The site has no upload endpoint.

| File | What it supplies |
| --- | --- |
| DAT.CSV | Raw X, Y and Z, magnitude and frequency plots |
| EVT.CSV | Start date, clock status, sensor settings and original events |
| EVT.TXT | Backup start timestamp when available |
| AI.CSV | Package events, measured grades, Edge AI grades and posture changes |
| ROAD.CSV | Road pattern, level, peak, duration, pattern, tree votes and signal quality per second |
| SUMMARY.CSV | Package totals, vibration RMS, tilt and capture quality |

The weekday comes from the recorded local date. Clock unverified means it may be a guess. Click the displayed date to enter the known start time for this session and report. A manual correction leaves the SD files unchanged.

## Explore the road timeline

Import the complete trip folder for **On device · Road v2**. The STM32 has already made each estimate. Road v1 files retain the original Smooth road, Highway and Pothole results. To try v2 with an older trip, select only DAT.CSV. Browser replay expects continuous 400 Hz LIS2DW12 readings in mg, ±16 g and elapsed sample time starting at zero. Old files may have unmarked gaps.

- Select a class to jump to its strongest interval. Drag the timeline or use the arrow keys. Choose View on chart to inspect X, Y and Z.
- Plain road includes quiet or light motion below 1 g after removing gravity. Speed breaker indicates an isolated bump or pair reaching 1 g. This timing rule has no labelled speed-breaker training examples. The sensor alone cannot identify the actual obstacle.
- Pothole indicates three bumps or two 4 g shocks within two seconds, at least 300 ms of motion reaching 1 g during the last second, or a 4 g shock supported by the forest. A 100 ms break below 1 g separates bumps. The detail panel shows the reason for the selected second.
- Level 2 means a peak of 4 g or at least 100 consecutive ms at 1 g or higher within that second. Lighter motion is Level 1. Quiet periods have no level. Unknown covers gaps, clipped samples and short intervals.
- Each road type shows its duration and share of recorded time on the trip page and in Export report. Every sample counts, including Unknown and the short final interval. Stops are included and can appear as Plain road in v2. The logger does not measure distance. A very small share is shown as <0.1%.
- The event log filters by the estimate at event start. Compare shows the largest time share and seconds at Level 2. Hover over that result for the full breakdown. One bump can span multiple rows. V2 votes measure support for a pothole in the original forest. They do not establish accuracy.
- Keep road-model.js, roads.js and road-view.js beside index.html when deploying. No CSV, firmware or training archive belongs in this directory.

## Understand the results

- Package status opens the quality and tilt details. The 4 g review trigger follows the high impact threshold in the package firmware. Set Review limits to the handling specifications for your product. A topple also triggers inspection. Within limits cannot establish that an item is undamaged.
- The original detector and package detector group impacts differently. For new recordings the overview uses the package data. Use the event source menu to inspect the original records separately. The Edge AI chart counts only scored impacts. A dash means unavailable. AI disagreements are differences between the measured and predicted grades.
- The package model estimates impact severity. A separate model estimates road patterns. Neither can confirm damage.
- The dynamic trace estimates gravity using the package logger's filter. Event markers show the saved peak at each event's start time. Raw axes and magnitude include gravity. Time on the graph is elapsed sample time, which may be compressed if capture was interrupted.
- Drag across the plot to zoom, or use the time buttons and slider. Click an event row to inspect it. Frequency view uses up to 4096 continuous samples at the center of the selected interval, a Hann window and the nominal sample rate.
- Export report opens the print dialog with the full trip overview, measured grades and eight strongest available impacts. Select Save as PDF.

## Host on Vercel

Use this folder as the site root, with index.html directly inside. Import its repository in Vercel, choose Other, leave the Build Command empty and use the project root as the Output Directory. Keep SD recordings and firmware outside the public site directory.

[Build settings in Vercel](https://vercel.com/docs/builds/configure-a-build)

The report layout draws on [SpotSee ShockLog](https://spotsee.io/blog/shocklog/). DM Sans and Lucide license files are in assets.
