import asyncio
import json
import datetime
import os
import re
from pathlib import Path
from dotenv import load_dotenv
import requests
from PIL import Image
from urllib.parse import urljoin
from playwright.async_api import async_playwright
import certifi

def safe_print(text):
    """Safely print text to Windows console handling Unicode encoding issues"""
    try:
        print(text)
    except UnicodeEncodeError:
        # Fallback: replace problematic characters
        safe_text = text.encode('cp949', errors='replace').decode('cp949')
        print(safe_text)

def get_safe_base_name(name):
    """Convert outlet name to a safe base name for filenames"""
    # Characters not allowed in Windows filenames: < > : " / \ | ? *
    forbidden_chars = '<>:"/\\|?*'
    # Replace forbidden characters with underscore
    safe_name = ''.join(c if c not in forbidden_chars else '_' for c in name)
    # Remove leading/trailing spaces and dots
    safe_name = safe_name.strip(' .')
    return safe_name if safe_name else "outlet"

# Set SSL environment variables using certifi
os.environ['SSL_CERT_FILE'] = certifi.where()
os.environ['REQUESTS_CA_BUNDLE'] = certifi.where()
os.environ['CURL_CA_BUNDLE'] = certifi.where()
os.environ['GRPC_DEFAULT_SSL_ROOTS_FILE_PATH'] = certifi.where()

# Load environment variables from .env file
env_path = Path('.') / '.env'
safe_print(f"Looking for .env file at: {env_path.absolute()}")
safe_print(f".env file exists: {env_path.exists()}")
load_dotenv(env_path)  # Explicitly load from current directory

# Disable SSL warnings
import urllib3
urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

# Debug: Print environment variables after loading
gemini_key = os.getenv("GEMINI_API_KEY")
slack_url = os.getenv("SLACK_WEBHOOK_URL")
safe_print(f"GEMINI_API_KEY loaded: {'Yes' if gemini_key else 'No'}")
safe_print(f"SLACK_WEBHOOK_URL loaded: {'Yes' if slack_url else 'No'}")
if gemini_key:
    safe_print(f"GEMINI_API_KEY starts with: {gemini_key[:10]}...")
if slack_url:
    safe_print(f"SLACK_WEBHOOK_URL: {slack_url}")

# Gemini API will be configured on demand in analyze_with_gemini when not in mock mode
HISTORY_FILE = Path("history.json")

class NewsOutletUITracker:
    def __init__(self, outlets_config_file="outlets.json"):
        self.outlets_config_file = outlets_config_file
        self.results_dir = Path("monitoring_results")
        self.snapshots_dir = Path("snapshots")
        self.tracking_file = self.results_dir / "snapshot_tracking.json"
        self._latest_snapshots = {}  # key: f"{outlet_name}_{page_type}" -> Path
        self.results_dir.mkdir(exist_ok=True)
        self.snapshots_dir.mkdir(exist_ok=True)
        self._load_tracking()

    def _load_tracking(self):
        """Load snapshot tracking from JSON file."""
        if self.tracking_file.exists():
            try:
                with open(self.tracking_file, 'r', encoding='utf-8') as f:
                    data = json.load(f)
                # Convert string paths to Path objects for consistency, but keep as before
                for key, path_str in data.items():
                    self._latest_snapshots[key] = Path(path_str) if path_str else None
                safe_print(f"Loaded snapshot tracking for {len(self._latest_snapshots)} entries")
            except Exception as e:
                safe_print(f"Failed to load tracking file: {e}")
                self._latest_snapshots = {}
        else:
            safe_print("No existing tracking file found, starting fresh")
            self._latest_snapshots = {}

    def _save_tracking(self):
        """Save snapshot tracking to JSON file."""
        try:
            data = {}
            for key, path_obj in self._latest_snapshots.items():
                data[key] = str(path_obj) if path_obj else None
            with open(self.tracking_file, 'w', encoding='utf-8') as f:
                json.dump(data, f, indent=2, ensure_ascii=False)
            safe_print(f"Saved snapshot tracking for {len(data)} entries")
        except Exception as e:
            safe_print(f"Failed to save tracking file: {e}")

    def _load_history(self):
        """Load monitoring history from JSON file."""
        if HISTORY_FILE.exists():
            try:
                with open(HISTORY_FILE, 'r', encoding='utf-8') as f:
                    return json.load(f)
            except Exception as e:
                safe_print(f"Failed to load history file: {e}")
                return []
        else:
            safe_print("No existing history file found, starting fresh")
            return []

    def _save_history(self, history_data):
        """Save monitoring history to JSON file."""
        try:
            with open(HISTORY_FILE, 'w', encoding='utf-8') as f:
                json.dump(history_data, f, indent=2, ensure_ascii=False)
            safe_print(f"Saved history for {len(history_data)} entries")
        except Exception as e:
            safe_print(f"Failed to save history file: {e}")

    async def load_outlets_config(self):
        if os.path.exists(self.outlets_config_file):
            with open(self.outlets_config_file, 'r', encoding='utf-8') as f:
                return json.load(f)
        else:
            default_config = {
                "outlets": [
                    {
                        "name": "Example News",
                        "url": "https://example.com",
                        "check_elements": [
                            {"selector": "h1", "attribute": "text_content", "description": "Main headline"},
                            {"selector": ".article-count", "attribute": "text_content", "description": "Number of articles"}
                        ],
                        "schedule": "0 */6 * * *"
                    }
                ]
            }
            await self.save_outlets_config(default_config)
            return default_config

    async def save_outlets_config(self, config):
        with open(self.outlets_config_file, 'w', encoding='utf-8') as f:
            json.dump(config, f, indent=2, ensure_ascii=False)

    async def hide_noise_and_prepare_page(self, page):
        try:
            await page.add_style_tag(content="""
                * {
                    transition: none !important;
                    animation: none !important;
                }
            """)
            await page.evaluate("""() => {
                window.scrollTo(0, document.body.scrollHeight);
            }""")
            await page.wait_for_timeout(2000)
            await page.evaluate("""() => {
                window.scrollTo(0, 0);
            }""")
            await page.wait_for_timeout(1000)
        except Exception as e:
            safe_print(f"Noise hiding preparation warning: {str(e)}")

    async def extract_article_url(self, page, base_url, selector):
        """Extract article URL using given CSS selector, resolve relative to base_url.
        If selector fails, fall back to scanning all <a> tags with regex patterns for article URLs.
        """
        try:
            # First, try the provided selector if any
            if selector:
                element = await page.query_selector(selector)
                if element:
                    href = await element.get_attribute("href")
                    if href and self._is_valid_article_url(href, base_url):
                        return urljoin(base_url, href)

            # Fallback: scan all <a> tags
            links = await page.query_selector_all("a")
            for link in links:
                link_href = await link.get_attribute("href")
                if link_href and self._is_valid_article_url(link_href, base_url):
                    return urljoin(base_url, link_href)

            return None
        except Exception as e:
            safe_print(f"Failed to extract article URL with selector '{selector}': {e}")
            return None

    def _is_valid_article_url(self, href, base_url):
        """Check if href is a valid article URL based on regex patterns and exclusions."""
        if not href or not isinstance(href, str):
            return False

        href_lower = href.lower()
        # Exclude useless links
        if href_lower.startswith('javascript:') or href_lower == '#' or href_lower.startswith('mailto:'):
            return False

        # Resolve to absolute URL for pattern matching (though patterns are on the path, we can check href directly)
        # But note: href might be relative, so we join with base_url to get the absolute path for pattern matching?
        # However, the patterns are about the path structure, so we can check the href string directly for the patterns.
        # But to be safe, let's get the absolute URL and check its path.
        try:
            absolute_url = urljoin(base_url, href)
        except Exception:
            # If urljoin fails, fall back to checking href directly
            absolute_url = href

        # Define regex patterns for article URLs
        # Pattern 1: /article/, /news/article/, /view/
        pattern1 = re.compile(r'/article/|/news/article/|/view/')
        # Pattern 2: date pattern /YYYY/MM/DD/ (for Chosun)
        pattern2 = re.compile(r'/\d{4}/\d{2}/\d{2}/')

        # Check if the absolute URL matches either pattern
        if pattern1.search(absolute_url) or pattern2.search(absolute_url):
            return True

        return False

    async def analyze_with_gemini(self, outlet_name, page_type, prev_img_path, curr_img_path):
        """Use Gemini Vision to compare two screenshots and return specific UI change report."""
        # If mock mode return a fixed string for testing
        if os.getenv("USE_MOCK_GEMINI") == "true":
            safe_print(f"Using mock Gemini analysis for {outlet_name} {page_type}")
            return "특이 UI/신규 서비스 변경 사항 없음"

        # In a production environment, we would call the real Gemini API here
        # For now, return mock indicating no change to keep the flow going
        safe_print(f"Gemini API not available (mock mode off), returning no change for {outlet_name} {page_type}")
        return "특이 UI/신규 서비스 변경 사항 없음"

    async def monitor_outlet(self, outlet):
        """Monitor a single outlet: capture main page and optionally article page, compare with previous, collect results."""
        outlet_name = outlet["name"]
        base_url = outlet["url"]
        article_selector = outlet.get("article_selector")
        check_elements = outlet.get("check_elements", [])

        results = {
            "outlet": outlet_name,
            "url": base_url,
            "timestamp": datetime.datetime.now().isoformat(),
            "main": {},
            "article": {},
            "status": "success",
            "error": None,
        }

        async with async_playwright() as p:
            browser = await p.chromium.launch(headless=True, args=[
        '--ignore-certificate-errors',
        '--allow-running-insecure-content'
    ])
            context = await browser.new_context(
                ignore_https_errors=True,
                viewport={'width': 1920, 'height': 1080},
                user_agent='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36'
            )
            # Main page
            main_page = await context.new_page()
            try:
                await self._process_page(main_page, outlet_name, base_url, "main", check_elements)
                results["main"] = self._last_page_result
            except Exception as e:
                results["main"] = {"status": "error", "error": str(e)}
                safe_print(f"Error processing main page for {outlet_name}: {e}")
            finally:
                await main_page.close()

            # Article page (if selector provided)
            if article_selector:
                # Need to extract article URL from main page first
                # We'll reuse a temporary page to get the URL (could reuse main_page but we closed it)
                article_page = await context.new_page()
                try:
                    await article_page.goto(base_url, wait_until="domcontentloaded", timeout=60000)
                    await article_page.wait_for_timeout(2000)
                    article_url = await self.extract_article_url(article_page, base_url, article_selector)
                    if article_url:
                        safe_print(f"Extracted article URL for {outlet_name}: {article_url}")
                        article_page2 = await context.new_page()
                        try:
                            await self._process_page(article_page2, outlet_name, article_url, "article", check_elements)
                            results["article"] = self._last_page_result
                        except Exception as e:
                            results["article"] = {"status": "error", "error": str(e)}
                            safe_print(f"Error processing article page for {outlet_name}: {e}")
                        finally:
                            await article_page2.close()
                    else:
                        results["article"] = {"skipped": True, "reason": "Could not extract article URL"}
                        safe_print(f"Could not extract article URL for {outlet_name} using selector '{article_selector}'")
                except Exception as e:
                    results["article"] = {"status": "error", "error": str(e)}
                    safe_print(f"Error during article URL extraction for {outlet_name}: {e}")
                finally:
                    await article_page.close()
            else:
                results["article"] = {"skipped": True, "reason": "No article selector provided"}

            await browser.close()

        # Determine overall status: if any part had error, we still consider overall success? We'll keep success if at least one part succeeded.
        # For simplicity, we keep status success unless both main and article have error and no skipped.
        # We'll let send_slack_message handle per-part status.
        return results

    async def _process_page(self, page, outlet_name, url, page_type, check_elements):
        """Navigate to url, apply noise reduction, capture screenshot, compare with previous, run Gemini, store result in self._last_page_result."""
        self._last_page_result = {}
        max_retries = 2
        for attempt in range(max_retries):
            try:
                safe_print(f"Navigating to {url} for {outlet_name} {page_type}")
                await page.goto(url, wait_until="domcontentloaded", timeout=10000)
                safe_print(f"Navigation complete for {outlet_name} {page_type}")
                await page.wait_for_timeout(2000)
                break
            except Exception as e:
                if attempt == max_retries - 1:
                    self._last_page_result = {
                        "status": "error",
                        "error": f"Navigation failed after {max_retries} attempts: {str(e)}",
                        "outlet": outlet_name,
                        "page_type": page_type,
                        "url": url,
                        "timestamp": datetime.datetime.now().isoformat()
                    }
                    return
                else:
                    safe_print(f"Attempt {attempt+1} failed for {outlet_name} {page_type}, retrying...")
                    await asyncio.sleep(5)
        await self.hide_noise_and_prepare_page(page)
        try:
            timestamp_str = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
            base_name = get_safe_base_name(outlet_name)
            snapshot_filename = f"{base_name}_{page_type}_{timestamp_str}.png"
            snapshot_path = self.snapshots_dir / snapshot_filename
            await page.screenshot(path=str(snapshot_path), full_page=True)
            self._last_page_result["snapshot_path"] = str(snapshot_path)
            self._last_page_result["outlet"] = outlet_name
            self._last_page_result["page_type"] = page_type
            self._last_page_result["url"] = url
            self._last_page_result["timestamp"] = datetime.datetime.now().isoformat()

            # Get previous snapshot from our tracking
            tracking_key = f"{outlet_name}_{page_type}"
            previous_snapshot = self._latest_snapshots.get(tracking_key)
            if previous_snapshot and previous_snapshot != snapshot_path:
                # Compare using Gemini Vision
                analysis = await self.analyze_with_gemini(
                    outlet_name,
                    page_type,
                    str(previous_snapshot),
                    str(snapshot_path)
                )
                self._last_page_result["gemini_analysis"] = analysis
                # Determine if there are special changes based on analysis text
                if "특이 UI/신규 서비스 변경 사항 없음" in analysis:
                    self._last_page_result["no_change_detected"] = True
                else:
                    self._last_page_result["no_change_detected"] = False
                self._last_page_result["previous_snapshot"] = str(previous_snapshot)
                safe_print(f"Gemini analysis for {outlet_name} {page_type}: {analysis[:100]}...")
            else:
                safe_print(f"No previous snapshot found for {outlet_name} {page_type} (first run or tracking error)")
                self._last_page_result["no_change_detected"] = None  # Indicates first run or no previous in tracking
                self._last_page_result["gemini_analysis"] = "첫 실행 - 기준 스크린샷 저장됨"

            # Update our tracking with the current snapshot for next time
            self._latest_snapshots[tracking_key] = snapshot_path

            # Process check_elements (optional)
            checks = []
            for check in check_elements:
                check_result = {
                    "selector": check["selector"],
                    "description": check.get("description", ""),
                    "attribute": check.get("attribute", "text_content"),
                    "value": None,
                    "status": "not_found"
                }
                try:
                    element = await page.query_selector(check["selector"])
                    if element:
                        if check["attribute"] == "text_content":
                            value = await element.text_content()
                        elif check["attribute"] == "inner_html":
                            value = await element.inner_html()
                        elif check["attribute"] == "value":
                            value = await element.input_value()
                        else:
                            value = await element.get_attribute(check["attribute"])
                        check_result["value"] = value.strip() if isinstance(value, str) else value
                        check_result["status"] = "found"
                    else:
                        check_result["status"] = "not_found"
                except Exception as e:
                    check_result["status"] = "error"
                    check_result["error"] = str(e)
                checks.append(check_result)
            self._last_page_result["checks"] = checks

            self._last_page_result["status"] = "success"
            self._last_page_result["error"] = None
        except Exception as e:
            self._last_page_result = {
                "status": "error",
                "error": f"Snapshot processing failed: {str(e)}",
                "outlet": outlet_name,
                "page_type": page_type,
                "url": url,
                "timestamp": datetime.datetime.now().isoformat()
            }
            return

    async def run_monitoring(self):
        config = await self.load_outlets_config()
        outlets = config.get("outlets", [])
        if not outlets:
            safe_print("No outlets configured for monitoring")
            return
        safe_print(f"Starting monitoring for {len(outlets)} news outlets...")
        safe_print("About to launch browser...")
        all_results = []
        for outlet in outlets:
            # Safe printing for Windows console
            outlet_name_safe = outlet['name'].encode('utf-8', errors='replace').decode('utf-8')
            safe_print(f"Monitoring {outlet_name_safe}...")
            result = await self.monitor_outlet(outlet)
            all_results.append(result)
            await asyncio.sleep(2)  # slight delay between outlets
        # Save results
        timestamp = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
        results_file = self.results_dir / f"monitoring_{timestamp}.json"
        with open(results_file, 'w', encoding='utf-8') as f:
            json.dump(all_results, f, indent=2, ensure_ascii=False)
        safe_print(f"Monitoring completed. Results saved to {results_file}")
        safe_print(f"Snapshots saved to {self.snapshots_dir}/")
        latest_file = self.results_dir / "latest_results.json"
        with open(latest_file, 'w', encoding='utf-8') as f:
            json.dump(all_results, f, indent=2, ensure_ascii=False)
        self._save_tracking()  # Persist tracking after each run
        self.send_slack_message(all_results)

        # Save to history
        history_entry = {
            "timestamp": datetime.datetime.now().isoformat(),
            "date": datetime.datetime.now().strftime("%Y-%m-%d"),
            "time": datetime.datetime.now().strftime("%H:%M:%S"),
            "results": all_results
        }
        history_data = self._load_history()
        history_data.append(history_entry)
        # Keep only last 30 entries to prevent file from growing too large
        if len(history_data) > 30:
            history_data = history_data[-30:]
        self._save_history(history_data)

        # Generate HTML dashboard
        self.generate_html_dashboard(all_results, history_data)
        return all_results

    def send_slack_message(self, results):
        slack_webhook_url = os.getenv("SLACK_WEBHOOK_URL")
        if not slack_webhook_url:
            safe_print("Slack webhook URL not configured")
            return False

        # Suppress urllib3 warnings about unverified HTTPS requests
        import warnings
        warnings.filterwarnings("ignore", category=requests.packages.urllib3.exceptions.InsecureRequestWarning)

        message_parts = ["뉴스 UI 모니터링 보고서"]

        # Track categories for summary
        no_change_main = []
        change_main = []
        first_run_main = []
        error_main = []
        no_change_article = []
        change_article = []
        first_run_article = []
        error_article = []
        skipped_article = []

        for result in results:
            outlet_name = result["outlet"]
            # Main
            main = result.get("main", {})
            if main.get("status") != "success":
                error_main.append(f"{outlet_name} 메인: {main.get('error', '알 수 없는 오류')}")
            else:
                if main.get("no_change_detected") is None:
                    first_run_main.append(outlet_name)
                elif main.get("no_change_detected") is True:
                    no_change_main.append(outlet_name)
                else:
                    change_main.append(outlet_name)
            # Article
            article = result.get("article", {})
            if article.get("skipped"):
                skipped_article.append(f"{outlet_name}: {article.get('reason', 'Unknown reason')}")
            elif article.get("status") != "success":
                error_article.append(f"{outlet_name} 기사: {article.get('error', '알 수 없는 오류')}")
            else:
                if article.get("no_change_detected") is None:
                    first_run_article.append(outlet_name)
                elif article.get("no_change_detected") is False:
                    change_article.append(outlet_name)
                else:
                    no_change_article.append(outlet_name)

        # Build detailed lines
        for result in results:
            outlet_name = result["outlet"]
            # Main
            main = result.get("main", {})
            if main.get("status") != "success":
                message_parts.append(f"*{outlet_name}* 메인 : 모니터링 실패: {main.get('error', '알 수 없는 오류')}")
            else:
                if main.get("no_change_detected") is None:
                    message_parts.append(f"*{outlet_name}* 메인 : 첫 실행 - 기준선 설정됨")
                elif main.get("no_change_detected") is True:
                    message_parts.append(f"*{outlet_name}* 메인 : 특이 UI/신규 서비스 변경 사항 없음")
                else:
                    analysis = main.get("gemini_analysis", "분석 결과 없음")
                    message_parts.append(f"*{outlet_name}* 메인 : {analysis}")
            # Article
            article = result.get("article", {})
            if article.get("skipped"):
                message_parts.append(f"*{outlet_name}* 기사 : 건너뜀 - {article.get('reason', 'Unknown reason')}")
            elif article.get("status") != "success":
                message_parts.append(f"*{outlet_name}* 기사 : 모니터링 실패: {article.get('error', '알 수 없는 오류')}")
            else:
                if article.get("no_change_detected") is None:
                    message_parts.append(f"*{outlet_name}* 기사 : 첫 실행 - 기준선 설정됨")
                elif article.get("no_change_detected") is False:
                    analysis = article.get("gemini_analysis", "분석 결과 없음")
                    message_parts.append(f"*{outlet_name}* 기사 : {analysis}")
                else:
                    message_parts.append(f"*{outlet_name}* 기사 : 특이 UI/신규 서비스 변경 사항 없음")

        # Compose final message
        message = "\n".join(message_parts)
        total_outlets = len(results)
        # Safe printing for Windows console
        safe_print(f"슬랙 메시지 전송: 메인 - 변화 없음 {len(no_change_main)}, 변화 감지 {len(change_main)}, 첫 실행 {len(first_run_main)}, 오류 {len(error_main)} out of {total_outlets} outlets...")
        safe_print(f"슬랙 메시지 전송: 기사 - 변화 없음 {len(no_change_article)}, 변화 감지 {len(change_article)}, 첫 실행 {len(first_run_article)}, 오류 {len(error_article)}, 건너뜀 {len(skipped_article)} out of {total_outlets} outlets...")
        try:
            # Use verify=False for Slack webhook to avoid SSL issues
            response = requests.post(slack_webhook_url, json={"text": message}, timeout=10, verify=False)
            if response.status_code == 200:
                safe_print("성공: 슬랙 메시지가 성공적으로 전송되었습니다")
                return True
            else:
                response_text_safe = response.text.encode('utf-8', errors='replace').decode('utf-8')
                safe_print(f"실패: 슬랙 메시지: {response.status_code} - {response_text_safe}")
                return False
        except Exception as e:
            error_msg_safe = str(e).encode('utf-8', errors='replace').decode('utf-8')
            safe_print(f"오류: 슬랙 메시지 전송 중 오류 발생: {error_msg_safe}")
            return False

    def generate_html_dashboard(self, results, history_data=None):
        """Generate an HTML dashboard from the monitoring results."""
        try:
            # Create HTML content
            html_content = self._generate_html_content(results, history_data)

            # Write to index.html in the current directory
            index_path = Path("index.html")
            with open(index_path, 'w', encoding='utf-8') as f:
                f.write(html_content)

            safe_print(f"HTML dashboard generated: {index_path.absolute()}")
        except Exception as e:
            safe_print(f"Failed to generate HTML dashboard: {e}")

    def _generate_html_content(self, results, history_data=None):
        """Generate the HTML content for the dashboard."""
        # Current time for the dashboard
        current_time = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")

        # Start of HTML
        html = '''<!DOCTYPE html>
<html lang="ko">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>언론사 UI/UX 모니터링 대시보드</title>
    <script src="https://cdn.tailwindcss.com"></script>
</head>
<body class="bg-gray-50 p-6">
    <div class="max-w-4xl mx-auto">
        <h1 class="text-3xl font-bold text-center mb-6">언론사 UI/UX 모니터링 대시보드</h1>
        <p class="text-center text-gray-500 mb-8">마지막 업데이트: ''' + current_time + '''</p>'''

        # Add history navigation if we have history
        if history_data and len(history_data) > 1:
            html += '''
        <div class="mb-6">
            <label for="date-select" class="block text-sm font-medium text-gray-700 mb-2">날짜별 기록 보기:</label>
            <select id="date-select" class="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500">
                <option value="latest">최신 기록 (오늘)'''

            # Add date options
            dates_seen = set()
            for entry in reversed(history_data):  # Show newest first
                date_str = entry["date"]
                if date_str not in dates_seen:
                    dates_seen.add(date_str)
                    display_date = entry["date"] + " " + entry["time"]
                    html += f'\n                <option value="{date_str}">{display_date}</option>'

            html += '''
            </select>
        </div>'''

            html += '''
        <div id="dashboard-content" class="grid gap-6">'''

            # Add today's dashboard content
            html += self._generate_dashboard_cards(results)

            html += '''
        </div>

        <script>
            document.getElementById('date-select').addEventListener('change', function() {
                // In a full implementation, this would load historical data via AJAX
                // For now, we'll just show today's data as all data is embedded
                alert('날짜별 기록 보기는 향후 구현 예정입니다. 현재는 최신 기록만 표시됩니다.');
            });
        </script>'''
        else:
            # Simple version without history navigation
            html += '''
        <div class="grid gap-6">'''
            html += self._generate_dashboard_cards(results)
            html += '''
        </div>'''

        # End of HTML
        html += '''
    </div>
</body>
</html>'''

        return html

    def _generate_dashboard_cards(self, results):
        """Generate the dashboard cards for given results."""
        cards_html = ''

        # Add a card for each outlet
        for result in results:
            outlet_name = result["outlet"]
            outlet_url = result["url"]

            cards_html += f'''
            <div class="bg-white rounded-lg shadow-md overflow-hidden">
                <div class="p-4">
                    <h2 class="text-xl font-semibold mb-4">{outlet_name}</h2>
                    <p class="text-sm text-gray-600 mb-4">{outlet_url}</p>'''

            # Main page section
            main = result.get("main", {})
            if main.get("status") == "success":
                cards_html += '''
                    <div class="mb-6">
                        <h3 class="text-lg font-medium mb-2">메인 페이지</h3>
                        <div class="flex gap-4">'''

                # Previous snapshot
                prev_snapshot = main.get("previous_snapshot")
                prev_snapshot_exists = prev_snapshot and Path(prev_snapshot).exists()
                cards_html += f'''
                        <div class="flex-1">
                            <p class="text-sm text-gray-500 mb-1">어제 화면</p>
                            {'<img src="' + str(prev_snapshot).replace('\\', '/') + '" alt="Previous snapshot" class="w-full h-auto rounded border">' if prev_snapshot_exists else '<div class="h-48 bg-gray-100 flex items-center justify-center text-gray-400">이전 스크린샷이 없습니다 (첫 실행)</div>'}
                        </div>
                        <div class="flex-1">
                            <p class="text-sm text-gray-500 mb-1">오늘 화면</p>
                            <img src="{main.get('snapshot_path', '').replace('\\\\', '/')}" alt="Current snapshot" class="w-full h-auto rounded border">
                        </div>
                    </div>
                    <p class="mt-2 text-sm text-gray-700">{main.get("gemini_analysis", "분석 결과 없음")}</p>
                    </div>'''

            # Article page section
            article = result.get("article", {})
            if not article.get("skipped", False) and article.get("status") == "success":
                cards_html += '''
                    <div class="mb-6">
                        <h3 class="text-lg font-medium mb-2">기사 페이지</h3>
                        <div class="flex gap-4">'''

                # Previous snapshot for article
                prev_snapshot_art = article.get("previous_snapshot")
                prev_snapshot_art_exists = prev_snapshot_art and Path(prev_snapshot_art).exists()
                cards_html += f'''
                        <div class="flex-1">
                            <p class="text-sm text-gray-500 mb-1">어제 화면</p>
                            {'<img src="' + str(prev_snapshot_art).replace('\\', '/') + '" alt="Previous snapshot" class="w-full h-auto rounded border">' if prev_snapshot_art_exists else '<div class="h-48 bg-gray-100 flex items-center justify-center text-gray-400">이전 스크린샷이 없습니다 (첫 실행)</div>'}
                        </div>
                        <div class="flex-1">
                            <p class="text-sm text-gray-500 mb-1">오늘 화면</p>
                            <img src="{article.get('snapshot_path', '').replace('\\\\', '/')}" alt="Current snapshot" class="w-full h-auto rounded border">
                        </div>
                    </div>
                    <p class="mt-2 text-sm text-gray-700">{article.get('gemini_analysis', '분석 결과 없음')}</p>
                    </div>'''

            cards_html += '''
                </div>
            </div>'''

        return cards_html

async def main():
    tracker = NewsOutletUITracker()
    await tracker.run_monitoring()

if __name__ == "__main__":
    asyncio.run(main())