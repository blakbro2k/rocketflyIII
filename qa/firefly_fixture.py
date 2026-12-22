"""Synthetic read-only Firefly endpoints for the disposable CI runner."""
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit, parse_qs


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        url = urlsplit(self.path)
        query = parse_qs(url.query)
        checking = {"id": "101", "attributes": {
            "name": "Checking", "type": "asset", "currency_code": "USD",
            "opening_balance_date": "2024-12-31", "opening_balance": "100",
            "current_balance_date": query.get("date", ["2025-01-31"])[0],
            "current_balance": "100"}}
        shop = {"id": "202", "attributes": {"name": "Shop", "type": "expense"}}
        if url.path == "/api/v1/accounts/101":
            data = checking
        elif url.path == "/api/v1/accounts":
            data = [a for a in [checking, shop] if query.get("type", ["all"])[0]
                    in ("all", a["attributes"]["type"])]
        elif url.path in ("/api/v1/tags", "/api/v1/accounts/101/transactions"):
            data = []
        else:
            return self.send_error(404)
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps({"data": data, "meta": {"pagination": {
            "total": len(data), "count": len(data), "per_page": 50,
            "current_page": 1, "total_pages": 1}}}).encode())


if __name__ == "__main__":
    ThreadingHTTPServer(("", 8081), Handler).serve_forever()
