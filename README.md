# News UI Monitor

A Python script that monitors the UI of Korean news outlets and sends Slack notifications when there are no significant changes detected.

## Features

- Automated monitoring of multiple news outlet websites
- Screenshot capture with noise reduction (hides ads, disables animations)
- UI change detection using perceptual hashing (pHash)
- Slack integration for notifications
- Persistent tracking of previous snapshots
- Safe handling of Unicode characters on Windows

## Setup

1. Install dependencies:
   ```bash
   pip install playwright pillow scipy python-dotenv requests
   ```

2. Install Playwright browsers:
   ```bash
   playwright install
   ```

3. Configure environment variables in `.env`:
   ```
   GEMINI_API_KEY=your_gemini_api_key_here
   SLACK_WEBHOOK_URL=your_slack_webhook_url_here
   ```

4. Configure outlets in `outlets.json` (already configured for 5 major Korean news outlets)

## Usage

Run the monitor:
```bash
python tracker.py
```

The script will:
1. Take screenshots of configured news outlets
2. Apply noise reduction techniques
3. Compare current screenshots with previous ones
4. Send Slack notifications with results
5. Save monitoring results and snapshots

## How It Works

1. **Noise Reduction**: Before taking screenshots, the script:
   - Disables CSS transitions and animations
   - Scrolls to bottom and back to top to trigger lazy loading

2. **Change Detection**: Uses perceptual hashing to compare screenshots:
   - Converts images to grayscale and resizes to 256x256
   - Applies DCT to get frequency components
   - Extracts 8x8 low-frequency DCT coefficients
   - Creates a 64-bit hash based on median values
   - Compares hash differences to determine similarity

3. **Slack Notifications**: Sends different messages based on results:
   - When no changes detected across all outlets: Special "no changes" message
   - When some outlets show changes: Lists which outlets changed
   - For first runs: Indicates baseline establishment
   - For errors: Reports monitoring failures

## Output

- Monitoring results: Saved in `monitoring_results/` as JSON files
- Snapshots: Saved in `snapshots/` directory
- Tracking: `snapshot_tracking.json` maintains references to latest snapshots
- Latest results: `monitoring_results/latest_results.json` always contains the most recent run

## Configuration

Outlets are configured in `outlets.json` with:
- Name of the outlet
- URL to monitor
- CSS selectors to check (for additional validation)
- Monitoring schedule (cron format, for reference)

## Requirements

- Python 3.7+
- Playwright
- Pillow (PIL)
- SciPy
- Requests
- Python-dotenv

## Notes

- The pHash comparison threshold is adjustable (currently 0.1 = 10% difference tolerance)
- SSL verification is disabled for Slack webhook calls due to certificate issues in some environments
- Safe printing handles Unicode encoding issues on Windows consoles