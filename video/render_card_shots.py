"""Render directory screenshots of the real Currensor card with live rates.

Each shot calls the live MCP server, feeds the result to the card exactly as ChatGPT's
Claude's MCP Apps host does, and saves a crisp PNG (2x) of the card alone.
Output: video/out/card_shots/<n>.png plus prompts.txt pairing each image with its prompt.
"""
import json
import subprocess
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

PROJECT_DIR = Path(__file__).parent.parent
OUT_DIR = Path(__file__).parent / "out" / "card_shots"
MCP_URL = "https://currensor-mcp.currensor-mcp.workers.dev/mcp"
CARD_WIDTH_PX = 720
SCALE = 2

SHOTS = [
    ("Convert 250 CAD to INR, EUR and JPY", {"amount": 250, "from": "CAD", "to": ["INR", "EUR", "JPY"]}),
    ("I have 2000 Australian dollars for a trip. What is that in Thai baht, Singapore dollars, Japanese yen and Indonesian rupiah?",
     {"amount": 2000, "from": "AUD", "to": ["THB", "SGD", "JPY", "IDR"]}),
    ("How much is 100 US dollars in British pounds?", {"amount": 100, "from": "USD", "to": ["GBP"]}),
    ("What is 50,000 Japanese yen in US dollars, euros, pounds and Swiss francs?",
     {"amount": 50000, "from": "JPY", "to": ["USD", "EUR", "GBP", "CHF"]}),
]


def card_html():
    script = "import('./mcp/src/card.js').then(m => process.stdout.write(m.CARD_HTML))"
    result = subprocess.run(["node", "-e", script], cwd=PROJECT_DIR, capture_output=True, text=True)
    if result.returncode != 0:
        raise RuntimeError(f"could not load card: {result.stderr.strip()}")
    return result.stdout


def live_conversion(arguments):
    # curl, not urllib: this Mac's python.org Python lacks root certificates.
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                       "params": {"name": "convert_currency", "arguments": arguments}})
    result = subprocess.run(["curl", "-sS", "--max-time", "20", "-X", "POST", MCP_URL,
                             "-H", "content-type: application/json",
                             "-H", "accept: application/json, text/event-stream", "-d", body],
                            capture_output=True, text=True)
    if result.returncode != 0:
        raise RuntimeError(f"could not reach server: {result.stderr.strip()}")
    reply = json.loads(result.stdout)
    if "error" in reply:
        raise RuntimeError(f"server error for {arguments}: {reply['error']}")
    return reply["result"]["structuredContent"]


def render(html, conversion, output_path, page):
    # Deliver the result the way Claude's MCP Apps host does: a tool-result message.
    page.set_content(html)
    message = {"jsonrpc": "2.0", "method": "ui/notifications/tool-result",
               "params": {"structuredContent": conversion}}
    page.evaluate("message => { document.documentElement.setAttribute('data-theme', 'dark');"
                  " window.postMessage(message, '*'); }", message)
    page.wait_for_timeout(800)
    page.locator("body").screenshot(path=str(output_path))


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    html = card_html()
    prompt_lines = []
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        for number, (prompt, arguments) in enumerate(SHOTS, start=1):
            context = browser.new_context(viewport={"width": CARD_WIDTH_PX, "height": 400},
                                          device_scale_factor=SCALE, color_scheme="dark")
            page = context.new_page()
            output_path = OUT_DIR / f"{number}.png"
            render(html, live_conversion(arguments), output_path, page)
            context.close()
            prompt_lines.append(f"{number}.png\t{prompt}")
        browser.close()
    (OUT_DIR / "prompts.txt").write_text("\n".join(prompt_lines) + "\n")
    print(OUT_DIR)


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, OSError, ValueError) as error:
        sys.exit(f"could not render shots: {error}")
