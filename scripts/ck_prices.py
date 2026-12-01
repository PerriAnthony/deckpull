"""Build prices/ck.json: Card Kingdom retail prices keyed by Scryfall id.

Output: {"date": "YYYY-MM-DD", "source": ..., "p": {scryfall_id: [normal, foil]}} (null where there is no price).
Tries Card Kingdom's public price list first (it carries Scryfall ids), then MTGJSON's daily prices.
"""
import gzip, json, os, sys, urllib.request, datetime

UA = {"User-Agent": "deckpull-prices/1.0 (+https://github.com/PerriAnthony/deckpull)"}

def get(url):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=300) as r:
        data = r.read()
    if url.endswith(".gz"):
        data = gzip.decompress(data)
    return json.loads(data)

def from_cardkingdom():
    j = get("https://api.cardkingdom.com/api/v2/pricelist")
    out = {}
    for x in j.get("data", []):
        sid = x.get("scryfall_id")
        try:
            price = float(x.get("price_retail") or 0)
        except ValueError:
            price = 0
        if not sid or price <= 0:
            continue
        slot = out.setdefault(sid, [None, None])
        i = 1 if str(x.get("is_foil")).lower() in ("true", "1") else 0
        slot[i] = price if slot[i] is None else min(slot[i], price)
    return out

def from_mtgjson():
    ids = get("https://mtgjson.com/api/v5/AllIdentifiers.json.gz")["data"]
    sid = {u: c.get("identifiers", {}).get("scryfallId") for u, c in ids.items()}
    del ids
    prices = get("https://mtgjson.com/api/v5/AllPricesToday.json.gz")["data"]
    out = {}
    for u, p in prices.items():
        ck = ((p.get("paper") or {}).get("cardkingdom") or {}).get("retail") or {}
        s = sid.get(u)
        if not s or not ck:
            continue
        last = lambda d: (list(d.values())[-1] if d else None)
        n, f = last(ck.get("normal") or {}), last(ck.get("foil") or ck.get("etched") or {})
        if n or f:
            out[s] = [n, f]
    return out

def main():
    out, source = None, ""
    for name, fn in (("cardkingdom", from_cardkingdom), ("mtgjson", from_mtgjson)):
        try:
            out = fn(); source = name
            if len(out) > 1000:
                break
            print(f"{name}: only {len(out)} prices, trying next", file=sys.stderr)
        except Exception as e:  # noqa: BLE001
            print(f"{name} failed: {e}", file=sys.stderr)
    if not out or len(out) < 1000:
        sys.exit("no Card Kingdom prices")
    os.makedirs("out", exist_ok=True)
    with open("out/ck.json", "w") as f:
        json.dump({"date": datetime.date.today().isoformat(), "source": source, "p": out}, f, separators=(",", ":"))
    print(f"{len(out)} cards from {source}")

main()
