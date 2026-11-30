#!/usr/bin/env python3
"""Capture design-gallery evidence for the PRD.

Uses the official webapp-testing approach: static HTML is opened directly via
file:// with Playwright, one capture per manifest state. Output is intentionally
mechanical (DOM text, links, controls, data-* hooks, screenshot) so the PRD
page card is written from evidence, not from memory.

Usage:
  python docs/product/tools/capture-design.py --only parent/01-home teacher/09-tasks-index
  python docs/product/tools/capture-design.py --all-v1
  python docs/product/tools/capture-design.py --only parent/01-home --state default
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from urllib.parse import quote

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[3]
MANIFEST = ROOT / "docs" / "product" / "prd.manifest.json"
EVIDENCE = ROOT / "docs" / "product" / "evidence"

KEY_DATA_ATTRS = (
    "data-href",
    "data-action",
    "data-toast",
    "data-state",
    "data-status",
    "data-id",
    "data-task-id",
    "data-notice-id",
    "data-variant",
    "data-fixture",
    "data-demo-state",
    "data-need-confirm",
)


def load_manifest() -> dict:
    return json.loads(MANIFEST.read_text(encoding="utf-8"))


def file_url(design: str, query: str) -> str:
    path = (ROOT / design / "index.html").resolve()
    url = path.as_uri()
    if query:
        url += "?" + query
    return url


def capture_state(page, design: str, state: dict, out_dir: Path) -> dict:
    query = state.get("query", "")
    url = file_url(design, query)
    design_url = f"{design}/index.html" + (f"?{query}" if query else "")
    errors: list[str] = []
    page_errors: list[str] = []

    def on_console(msg):
        if msg.type == "error":
            errors.append(msg.text)

    def on_pageerror(exc):
        page_errors.append(str(exc))

    page.on("console", on_console)
    page.on("pageerror", on_pageerror)
    page.goto(url, wait_until="load")
    page.wait_for_timeout(800)

    # Dynamic states (no URL query) record the interaction that reaches them.
    for action in state.get("actions") or []:
        selector = action.get("click")
        if not selector:
            raise ValueError(f"unsupported action in {state['id']}: {action}")
        page.click(selector)
        page.wait_for_timeout(int(action.get("wait_ms", 300)))

    data = page.evaluate(
        """(keyAttrs) => {
          const clean = (s) => (s || '').replace(/\\s+/g, ' ').trim();
          const textOf = (el) => clean(el.innerText || el.textContent || '');
          const attrsOf = (el) => {
            const out = {};
            for (const name of keyAttrs) {
              const v = el.getAttribute(name);
              if (v !== null) out[name] = v;
            }
            return out;
          };
          const visible = (el) => {
            const r = el.getBoundingClientRect();
            const cs = getComputedStyle(el);
            return r.width > 0 && r.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden';
          };
          const all = [...document.querySelectorAll('*')];
          return {
            title: document.title,
            h1: [...document.querySelectorAll('h1')].map(textOf).filter(Boolean),
            h2: [...document.querySelectorAll('h2')].map(textOf).filter(Boolean),
            h3: [...document.querySelectorAll('h3')].map(textOf).filter(Boolean),
            bodyText: clean(document.body ? document.body.innerText : ''),
            links: [...document.querySelectorAll('a')].filter(visible).map((el) => ({
              text: textOf(el),
              href: el.getAttribute('href'),
              ariaLabel: el.getAttribute('aria-label'),
              ...attrsOf(el),
            })),
            buttons: [...document.querySelectorAll('button, [role="button"], [data-action], [data-toast]')]
              .filter(visible)
              .map((el) => ({
                tag: el.tagName.toLowerCase(),
                text: textOf(el),
                disabled: !!el.disabled || el.getAttribute('aria-disabled') === 'true',
                ariaLabel: el.getAttribute('aria-label'),
                ...attrsOf(el),
              })),
            inputs: [...document.querySelectorAll('input, textarea, select')].map((el) => ({
              tag: el.tagName.toLowerCase(),
              type: el.getAttribute('type'),
              name: el.getAttribute('name'),
              placeholder: el.getAttribute('placeholder'),
              value: el.value || '',
              disabled: !!el.disabled,
              ariaLabel: el.getAttribute('aria-label'),
            })),
            dataElements: all
              .filter((el) => [...el.attributes].some((a) => a.name.startsWith('data-')))
              .filter(visible)
              .map((el) => ({
                tag: el.tagName.toLowerCase(),
                text: textOf(el).slice(0, 180),
                ...attrsOf(el),
              })),
            overflowX: document.documentElement.scrollWidth > window.innerWidth,
            scrollWidth: document.documentElement.scrollWidth,
            scrollHeight: document.documentElement.scrollHeight,
          };
        }""",
        list(KEY_DATA_ATTRS),
    )

    shot = out_dir / f"{state['id']}.png"
    page.screenshot(path=str(shot), full_page=False)
    data.update(
        {
            "url": design_url,
            "state": state,
            "screenshot": shot.relative_to(ROOT).as_posix(),
            "consoleErrors": errors,
            "pageErrors": page_errors,
        }
    )
    page.remove_listener("console", on_console)
    page.remove_listener("pageerror", on_pageerror)
    return data


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--only", nargs="+", default=[])
    parser.add_argument("--all-v1", action="store_true")
    parser.add_argument("--state", default=None, help="only capture this state id")
    parser.add_argument("--channel", default="chrome")
    args = parser.parse_args()

    manifest = load_manifest()
    pages = manifest["pages"]
    if args.all_v1:
        selected = [p for p in pages if p["scope"] == "v1"]
    elif args.only:
        wanted = set(args.only)
        selected = [p for p in pages if p["id"] in wanted]
    else:
        selected = [p for p in pages if p["scope"] == "v1"]

    missing = set(args.only) - {p["id"] for p in selected}
    if missing:
        print("Unknown page id(s):", ", ".join(sorted(missing)))
        return 2

    total = 0
    with sync_playwright() as p:
        browser = p.chromium.launch(channel=args.channel, headless=True)
        page = browser.new_page(viewport={"width": 390, "height": 844}, device_scale_factor=2)
        for page_def in selected:
            if page_def["scope"] != "v1":
                continue
            out_dir = EVIDENCE / page_def["id"].replace("/", "-")
            out_dir.mkdir(parents=True, exist_ok=True)
            states = page_def.get("states") or [{"id": "default", "query": ""}]
            for state in states:
                if args.state and state["id"] != args.state:
                    continue
                data = capture_state(page, page_def["design"], state, out_dir)
                (out_dir / f"{state['id']}.json").write_text(
                    json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8"
                )
                total += 1
                print(
                    f"{page_def['id']} {state['id']}: "
                    f"{len(data['bodyText'])} chars, "
                    f"{len(data['consoleErrors'])} console errors, "
                    f"overflowX={data['overflowX']}"
                )
        browser.close()

    print(f"captured {total} state(s) -> {EVIDENCE.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    raise SystemExit(main())
