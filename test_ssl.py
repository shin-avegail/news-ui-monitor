import os
import certifi

# Set SSL environment variables BEFORE importing anything that might make HTTP requests
certifi_path = certifi.where()
os.environ['SSL_CERT_FILE'] = certifi_path
os.environ['REQUESTS_CA_BUNDLE'] = certifi_path
os.environ['CURL_CA_BUNDLE'] = certifi_path
os.environ['GRPC_DEFAULT_SSL_ROOTS_FILE_PATH'] = certifi_path

print(f"Certifi path: {certifi_path}")
print(f"SSL_CERT_FILE set to: {os.environ.get('SSL_CERT_FILE')}")
print(f"REQUESTS_CA_BUNDLE set to: {os.environ.get('REQUESTS_CA_BUNDLE')}")
print(f"GRPC_DEFAULT_SSL_ROOTS_FILE_PATH set to: {os.environ.get('GRPC_DEFAULT_SSL_ROOTS_FILE_PATH')}")

# Now test making an HTTPS request
import requests
import urllib3

# Disable warnings for unverified requests (we're using verify=False for Slack)
urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

try:
    # Test with a simple request to a known site
    response = requests.get('https://httpbin.org/get', timeout=10)
    print(f"Request successful: {response.status_code}")
except Exception as e:
    print(f"Request failed: {e}")

# Test with Slack webhook URL (if configured)
slack_url = os.getenv("SLACK_WEBHOOK_URL")
if slack_url:
    try:
        response = requests.post(slack_url, json={"text": "Test message"}, timeout=10, verify=False)
        print(f"Slack request successful: {response.status_code}")
    except Exception as e:
        print(f"Slack request failed: {e}")
else:
    print("SLACK_WEBHOOK_URL not set")