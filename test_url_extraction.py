import re
from urllib.parse import urljoin

def _is_valid_article_url(href, base_url):
    """Check if href is a valid article URL based on regex patterns and exclusions."""
    if not href or not isinstance(href, str):
        return False

    href_lower = href.lower()
    # Exclude useless links
    if href_lower.startswith('javascript:') or href_lower == '#' or href_lower.startswith('mailto:'):
        return False

    # Resolve to absolute URL for pattern matching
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

# Test cases based on user's examples
test_cases = [
    # (href, base_url, expected_result, description)
    ("/category/2026/08/27/0012345678/", "https://www.chosun.com", True, "조선일보 date-based article URL"),
    ("/news/article/A2026082711050001817", "https://www.hankookilbo.com", True, "한국일보 article URL"),
    ("/article/12345", "https://example.com", True, "Generic article URL"),
    ("/news/article/67890", "https://example.com", True, "News article URL"),
    ("/view/98765", "https://example.com", True, "View article URL"),
    ("/some/other/page", "https://example.com", False, "Non-article page"),
    ("javascript:void(0)", "https://example.com", False, "JavaScript link"),
    ("#", "https://example.com", False, "Anchor link"),
    ("mailto:test@example.com", "https://example.com", False, "Mailto link"),
    ("/category/2026/08/27/", "https://www.chosun.com", False, "Date path without article ID (should be false based on pattern)"),
]

print("Testing URL validation logic:")
print("=" * 50)

all_passed = True
for href, base_url, expected, description in test_cases:
    result = _is_valid_article_url(href, base_url)
    status = "PASS" if result == expected else "FAIL"
    if result != expected:
        all_passed = False
    print(f"{status}: {description}")
    print(f"  HREF: {href}")
    print(f"  BASE: {base_url}")
    print(f"  Expected: {expected}, Got: {result}")
    print()

if all_passed:
    print("All tests PASSED!")
else:
    print("Some tests FAILED!")

# Additional test: check what absolute URLs look like
print("\nAbsolute URL examples:")
print("-" * 30)
examples = [
    ("/category/2026/08/27/0012345678/", "https://www.chosun.com"),
    ("/news/article/A2026082711050001817", "https://www.hankookilbo.com"),
    ("article/12345", "https://example.com/path/"),
]
for href, base_url in examples:
    absolute = urljoin(base_url, href)
    print(f"{href} + {base_url} = {absolute}")