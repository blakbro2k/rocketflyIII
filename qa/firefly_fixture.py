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
        dates = ["2025-01-04", "2025-03-29"]
        snapshot = checking["attributes"]
        snapshot["current_balance"] = str(100 - 8 * sum(d <= snapshot["current_balance_date"] for d in dates))
        shop = {"id": "202", "attributes": {"name": "Shop", "type": "expense"}}
        if url.path == "/api/v1/currencies":
            data = [{"id": "1", "attributes": {"code": "USD", "symbol": "$", "decimal_places": 2}}]
        elif url.path == "/api/v1/accounts/102":
            data = {"id":"102", "attributes": {**checking["attributes"], "name":"Opening Checking",
                "current_balance":"100" if query.get("date", ["2025-01-31"])[0] >= "2025-01-01" else "0", "opening_balance":"100", "opening_balance_date":"2025-01-01"}}
        elif url.path == "/api/v1/accounts/102/transactions":
            data = [{"id": "30", "attributes": {"transactions": [{
                "transaction_journal_id": "30", "source_id": "999", "destination_id": "102",
                "currency_code": "USD", "type": "opening balance", "amount": "100.00",
                "date": "2025-01-01", "description": "Synthetic initial balance"
            }]}}] if query["start"][0] <= "2025-01-01" <= query["end"][0] else []
        elif url.path == "/api/v1/accounts/101":
            data = checking
        elif url.path == "/api/v1/accounts":
            zero = {"id":"102", "attributes":{**checking["attributes"], "name":"Opening Checking",
                "current_balance":"100" if query.get("date", ["2025-01-31"])[0] >= "2025-01-01" else "0", "opening_balance":"100", "opening_balance_date":"2025-01-01"}}
            data = [a for a in [checking, zero, shop] if query.get("type", ["all"])[0]
                    in ("all", a["attributes"]["type"])]
        elif url.path == "/api/v1/accounts/101/transactions":
            data = [{"id": str(i), "attributes": {"transactions": [{
                "transaction_journal_id": str(i), "source_id": "101", "destination_id": "202",
                "currency_code": "USD", "type": "withdrawal", "amount": "8.00",
                "date": date, "description": "Ledger debit " + date
            }]}} for i, date in enumerate(dates, 1) if query["start"][0] <= date <= query["end"][0]]
        elif url.path == "/api/v1/tags":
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
