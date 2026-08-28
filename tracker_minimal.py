import asyncio
from playwright.async_api import async_playwright
import json
import datetime
import os
from pathlib import Path
from dotenv import load_dotenv

load_dotenv()

class NewsOutletUITracker:
    def __init__(self, outlets_config_file="outlets.json"):
        self.outlets_config_file = outlets_config_file
        self.results_dir = Path("monitoring_results")
        self.snapshots_dir = Path("snapshots")
        self.results_dir.mkdir(exist_ok=True)
        self.snapshots_dir.mkdir(exist_ok=True)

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
                const selectors = [
                    '[id*="ad"]', '[class*="ad"]',
                    '[id*="popup"]', '[class*="popup"]',
                    '[id*="banner"]', '[class*="banner"]',
                    '[id*="advert"]', '[class*="advert"]',
                    '[id*="promo"]', '[class*="promo"]',
                    '.ad', '.popup', '.banner', '.advert', '.promo',
                    '#ad', '#popup', '#banner', '#advert', '#promo',
                    '.adsbygoogle', '.google-auto-placed',
                    '[data-ad]', '[data-banner]',
                    'iframe[src*="ad"]', 'iframe[src*="doubleclick"]',
                    'iframe[src*="ads"]', 'iframe[src*="googlesyndication"]'
                ];
                selectors.forEach(selector => {
                    document.querySelectorAll(selector).forEach(el => {
                        el.style.display = 'none !important';
                        el.style.visibility = 'hidden';
                    });
                });
                const fixedEls = document.querySelectorAll('div');
                fixedEls.forEach(el => {
                    const style = window.getComputedStyle(el);
                    if (style.position === 'fixed' &&
                        (style.bottom === '0px' || style.top === '0px')) {
                        if (el.innerText.includes('쿠키') ||
                            el.innerText.includes('privacy') ||
                            el.innerText.includes('approve') ||
                            el.innerText.includes('accept')) {
                            el.style.display = 'none';
                        }
                    }
                });
            }""")
            await page.evaluate("""() => {
                window.scrollTo(0, 3000);
                return new Promise(resolve => setTimeout(resolve, 2000));
            }""")
            await page.wait_for_timeout(2000)
            await page.evaluate("""() => {
                window.scrollTo(0, 0);
                return new Promise(resolve => setTimeout(resolve, 1000));
            }""")
            await page.wait_for_timeout(1000)
        except Exception as e:
            print(f"Noise hiding preparation warning: {e}")

    async def monitor_outlet(self, page, outlet):
        results = {
            "outlet": outlet["name"],
            "url": outlet["url"],
            "timestamp": datetime.datetime.now().isoformat(),
            "checks": [],
            "status": "success",
            "error": None,
            "snapshot_path": None
        }
        max_retries = 2
        for attempt in range(max_retries):
            try:
                await page.goto(outlet["url"], wait_until="domcontentloaded", timeout=60000)
                await page.wait_for_timeout(3000)
                break
            except Exception as e:
                if attempt == max_retries - 1:
                    results["status"] = "error"
                    results["error"] = f"Navigation failed after {max_retries} attempts: {str(e)}"
                    return results
                else:
                    print(f"Attempt {attempt+1} failed for {outlet['name']}, retrying...")
                    await asyncio.sleep(5)
        await self.hide_noise_and_prepare_page(page)
        try:
            timestamp_str = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
            safe_name = "".join(c for c in outlet["name"] if c.isalnum() or c in (' ', '-', '_')).rstrip()
            snapshot_filename = f"{safe_name}_{timestamp_str}.png"
            snapshot_path = self.snapshots_dir / snapshot_filename
            await page.screenshot(path=str(snapshot_path), full_page=True)
            results["snapshot_path"] = str(snapshot_path)
        except Exception as e:
            results["status"] = "error"
            results["error"] = f"Screenshot failed: {str(e)}"
            return results
        for check in outlet.get("check_elements", []):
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
            results["checks"].append(check_result)
        return results

    async def run_monitoring(self):
        config = await self.load_outlets_config()
        outlets = config.get("outlets", [])
        if not outlets:
            print("No outlets configured for monitoring")
            return
        print(f"Starting monitoring for {len(outlets)} news outlets...")
        async with async_playwright() as p:
            browser = await p.chromium.launch(headless=True)
            context = await browser.new_context(
                viewport={'width': 1920, 'height': 1080},
                user_agent='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36'
            )
            page = await context.new_page()
            all_results = []
            for outlet in outlets:
                print(f"Monitoring {outlet['name']}...")
                result = await self.monitor_outlet(page, outlet)
                all_results.append(result)
                await asyncio.sleep(3)
            await browser.close()
        timestamp = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
        results_file = self.results_dir / f"monitoring_{timestamp}.json"
        with open(results_file, 'w', encoding='utf-8') as f:
            json.dump(all_results, f, indent=2, ensure_ascii=False)
        print(f"Monitoring completed. Results saved to {results_file}")
        print(f"Snapshots saved to {self.snapshots_dir}/")
        latest_file = self.results_dir / "latest_results.json"
        with open(latest_file, 'w', encoding='utf-8') as f:
            json.dump(all_results, f, indent=2, ensure_ascii=False)
        return all_results

async def main():
    tracker = NewsOutletUITracker()
    await tracker.run_monitoring()

if __name__ == "__main__":
    asyncio.run(main())