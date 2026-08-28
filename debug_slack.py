import os
import requests
from dotenv import load_dotenv

load_dotenv()

def test_slack_detailed():
    slack_webhook_url = os.getenv("SLACK_WEBHOOK_URL")
    print(f"Slack webhook URL: {slack_webhook_url}")
    print(f"URL length: {len(slack_webhook_url) if slack_webhook_url else 0}")

    if not slack_webhook_url:
        print("ERROR: Slack webhook URL not configured")
        return False

    # Test 1: Simple message
    payload1 = {"text": "🧪 Test 1: Simple message"}
    try:
        print("\n--- Test 1: Simple message ---")
        response1 = requests.post(slack_webhook_url, json=payload1, timeout=10, verify=False)
        print(f"Status: {response1.status_code}")
        print(f"Response: {response1.text}")
        if response1.status_code == 200:
            print("✅ Test 1 PASSED")
        else:
            print("❌ Test 1 FAILED")
    except Exception as e:
        print(f"❌ Test 1 ERROR: {e}")

    # Test 2: Message with no changes text
    payload2 = {"text": "📰 *News UI Monitoring Report*\n\n✅ *All monitored sites show no significant UI changes today*"}
    try:
        print("\n--- Test 2: No changes message ---")
        response2 = requests.post(slack_webhook_url, json=payload2, timeout=10, verify=False)
        print(f"Status: {response2.status_code}")
        print(f"Response: {response2.text}")
        if response2.status_code == 200:
            print("✅ Test 2 PASSED")
        else:
            print("❌ Test 2 FAILED")
    except Exception as e:
        print(f"❌ Test 2 ERROR: {e}")

    return True

if __name__ == "__main__":
    test_slack_detailed()