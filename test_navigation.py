import asyncio
from playwright.async_api import async_playwright

async def test_navigation():
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        context = await browser.new_context(ignore_https_errors=True)
        page = await context.new_page()
        try:
            print("Navigating to https://www.chosun.com")
            await page.goto("https://www.chosun.com", wait_until="domcontentloaded", timeout=10000)
            print("Navigation succeeded")
            title = await page.title()
            print(f"Title: {title}")
        except Exception as e:
            print(f"Error: {e}")
        finally:
            await page.close()
            await browser.close()

asyncio.run(test_navigation())