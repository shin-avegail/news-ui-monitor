import os
import requests
from dotenv import load_dotenv

load_dotenv()

def test_slack():
    slack_webhook_url = os.getenv("SLACK_WEBHOOK_URL")
    print(f"Slack webhook URL: {slack_webhook_url}")

    if not slack_webhook_url:
        print("Slack webhook URL not configured")
        return False

    payload = {
        "text": "Test message from news UI monitor with verify=False"
    }

    try:
        print("Sending test message to Slack with verify=False...")
        response = requests.post(slack_webhook_url, json=payload, timeout=10, verify=False)
        print(f"Response status: {response.status_code}")
        print(f"Response text: {response.text}")

        if response.status_code == 200:
            print("Slack message sent successfully")
            return True
        else:
            print(f"Failed to send Slack message: {response.status_code}")
            return False
    except Exception as e:
        print(f"Error sending Slack message: {str(e)}")
        return False

if __name__ == "__main__":
    test_slack()