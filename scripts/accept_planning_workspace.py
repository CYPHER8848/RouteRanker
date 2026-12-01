"""Verify a planner can compare dated routes, check a forecast and export a saved scenario."""
import csv
import json
from math import isclose
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from browser_acceptance import button, open_workspace

OUT = Path("reports/application_acceptance")
OUT.mkdir(parents=True, exist_ok=True)


def read_download(page, control, destination):
    with page.expect_download() as pending:
        control.click()
    pending.value.save_as(destination)
    with destination.open(encoding="utf-8-sig", newline="") as source:
        return list(csv.DictReader(source))


with sync_playwright() as playwright:
    browser, page, errors = open_workspace(playwright)
    page.get_by_label("Map layout", exact=True).select_option("compact")
    route_path = page.locator(".leaflet-overlay-pane path").first
    route_path.wait_for()
    route_path.dispatch_event("click")
    expect(page.get_by_label("Selected route", exact=True)).to_have_value("M34+")

    with page.expect_response(lambda response: "/api/routes/compare?" in response.url) as pending:
        button(page, "Compare routes").click()
    assert pending.value.ok, pending.value.status
    comparison = pending.value.json()
    values = {row["route"]: row for row in comparison["items"]}
    table = page.get_by_role("table", name="Route comparison on shared eligible dates")
    expect(table.locator("tbody tr")).to_have_count(5)
    exported = read_download(page, button(page, "Download comparison CSV"), OUT / "matched_comparison.csv")
    assert len(exported) == 5
    for row in exported:
        measure = row["measure"]
        a = values[row["first_route"]][measure]
        b = values[row["second_route"]][measure]
        assert float(row["first_value"]) == a and float(row["second_value"]) == b
        assert isclose(float(row["second_minus_first"]), b - a)
        assert row["matched_dates"].split("|") == comparison["context"]["common_dates"]
        assert int(row["matched_date_count"]) == comparison["context"]["common_days"]
    peer = page.get_by_label("Compare with", exact=True)
    peer.select_option("M34+")
    expect(page.get_by_text("Choose a different route", exact=False)).to_be_visible()
    expect(button(page, "Download comparison CSV")).to_have_count(0)
    peer.select_option("M34A+")
    page.get_by_label("Period start", exact=True).fill("2025-01-01")
    page.get_by_label("Period end", exact=True).fill("2025-01-15")
    expect(page.get_by_role("heading", name="No shared eligible dates")).to_be_visible()
    expect(button(page, "Download comparison CSV")).to_have_count(0)

    page.get_by_role("navigation", name="Main menu").get_by_role("button", name="Forecast", exact=True).click()
    button(page, "Evaluate preceding 7 days").click()
    expect(page.get_by_text("Model MAE", exact=True)).to_be_visible(timeout=120_000)
    with page.expect_response(lambda response: response.url.endswith("/api/forecasts")
                              and response.request.method == "POST") as pending:
        button(page, "Generate forecast").click()
    forecast = pending.value.json()
    assert forecast["prediction"] is not None
    button(page, "Use forecast in service scenario").click()
    expect(page.get_by_label("Demand source", exact=True)).to_have_value("forecast")
    expect(page.get_by_label("Baseline date", exact=True)).to_have_value(forecast["target_date"])
    page.get_by_label("Proposed scheduled trips").fill("0")
    with page.expect_response(lambda response: response.url.endswith("/api/scenarios")
                              and response.request.method == "POST") as pending:
        button(page, "Calculate and save scenario").click()
    assert pending.value.status == 201, pending.value.text()
    saved = pending.value.json()
    assert saved["forecast_id"] == forecast["id"] and saved["proposed"]["scheduled_trips"] == 0
    expect(page.get_by_role("table", name="Baseline and proposed service", exact=False)).to_have_count(1)
    exported = read_download(page, button(page, "Download scenario CSV"), OUT / "scenario_comparison.csv")
    assert len(exported) == 5
    rows = {row["measure"]: row for row in exported}
    assert all(row["scenario_id"] == saved["id"] and row["service_date"] == saved["date"]
               and row["demand_source"] == "forecast" and row["forecast_id"] == forecast["id"]
               and row["assumptions"] for row in exported)
    assert float(rows["Scheduled departures"]["proposed"]) == 0
    assert float(rows["Scheduled departures"]["change"]) == -saved["baseline"]["scheduled_trips"]
    assert rows["Boardings per departure"]["proposed"] == ""
    assert rows["Boardings per service hour"]["change"] == ""
    expect(page.get_by_role("alert")).to_have_count(0)
    assert not errors, errors
    page.screenshot(path=str(OUT / "scenario_workspace.png"), full_page=True)
    browser.close()

(OUT / "planning_interactions.json").write_text(json.dumps({
    "comparison_shared_dates": comparison["context"]["common_days"],
    "comparison_metrics_checked": len(comparison["items"]) * 5,
    "empty_and_same_route_selections": True, "comparison_csv_verified": True,
    "historical_forecast_evaluation": True, "forecast_scenario_link": forecast["id"],
    "scenario_csv_verified": True, "zero_service_table_visible": True,
    "scenario_id": saved["id"], "javascript_errors": errors,
}, indent=2))
print("Route comparison, forecast handoff and scenario exports passed")
