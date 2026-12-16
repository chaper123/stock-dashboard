"""engine/discipline.py：台股配置紀律（已投入判定、比例與偏離、建議分配、檢查月、月底、休市、連續投入月數）。"""
import datetime as dt
import json
import subprocess
import sys

import pytest

from helpers import ENGINE, load_module

dp = load_module("discipline.py", "engine_discipline")

HOLD_HEAD = ["市場", "代號", "名稱", "股數（券商確認）", "總成本（原幣，含費）", "幣別", "平均成本", "交易紀錄股數",
             "股數差異", "確認日", "來源"]
TRADE_HEAD = ["日期", "市場", "代號", "買賣", "股數", "成交價", "幣別", "手續費", "交割金額（原幣，含費）",
              "匯率（USD/TWD）", "台幣金額", "計入資金池", "台幣金額來源", "備註"]


def hold(*rows):
    return {"values": [HOLD_HEAD] + [["台股" if c[0].isdigit() else "美股", c, "", f"{s:,}", "", "", "", "", "", "", ""]
                                     for c, s in rows]}


def trade(date, code, shares, price, twd="", market="台股", side="買進", settle=""):
    return [date, market, code, side, str(shares), str(price), "TWD" if market == "台股" else "USD", "", settle, "", twd,
            "是", "", ""]


# 帳本 2026-10-30 的實際格式（數字照抄）
LEDGER_HOLD = {"values": [HOLD_HEAD,
                          ["台股", "009816", "凱基台灣TOP50", "979", "13,344.00", "TWD", "13.63", "979", "0", "2026-10-15", "x"],
                          ["美股", "GOOGL", "Alphabet A", "0.1826", "62.10", "USD", "340.09", "0.1826", "0", "2026-10-13", "x"],
                          ["美股", "VOO", "先鋒標普500 ETF", "0.1262", "82.40", "USD", "652.93", "0.1262", "0", "2026-10-13", "x"],
                          ["台股", "00981A", "主動統一台股增長", "101", "2,986.00", "TWD", "29.56", "101", "0", "2026-10-29", "x"]]}
LEDGER_TRADES = {"values": [TRADE_HEAD,
                            ["2026-04-08", "台股", "009816", "買進", "89", "11.19", "TWD", "", "", "", "", "否", "未提供", ""],
                            ["2026-04-13", "台股", "009816", "買進", "123", "11.39", "TWD", "", "", "", "", "否", "未提供", ""],
                            ["2026-04-17", "美股", "VOO", "買進", "0.1262", "652.35", "USD", "0.07", "82.40", "", "", "否", "", ""],
                            ["2026-05-07", "台股", "009816", "買進", "213", "14.13", "TWD", "", "", "", "", "否", "未提供", ""],
                            ["2026-05-18", "台股", "009816", "買進", "49", "13.58", "TWD", "", "", "", "", "否", "未提供", ""],
                            ["2026-06-08", "台股", "009816", "買進", "207", "14.48", "TWD", "", "", "", "", "否", "未提供", ""],
                            ["2026-07-29", "台股", "009816", "買進", "220", "13.65", "TWD", "", "", "", "", "否", "未提供", ""],
                            ["2026-09-29", "美股", "GOOGL", "買進", "0.1826", "339.81", "USD", "0.05", "62.10", "", "", "否", "", ""],
                            ["2026-10-13", "台股", "00981A", "買進", "28", "31.12", "TWD", "1.00", "872.00", "", "872", "是", "", ""],
                            ["2026-10-15", "台股", "009816", "買進", "78", "16.26", "TWD", "1.00", "1,269.00", "", "1,269", "是", "", ""],
                            ["2026-10-15", "台股", "00981A", "買進", "43", "29.73", "TWD", "1.00", "1,279.00", "", "1,279", "是", "", ""],
                            ["2026-10-29", "台股", "00981A", "買進", "30", "27.83", "TWD", "1.00", "835.00", "", "835", "是", "", ""]]}


@pytest.fixture
def data(tmp_path):
    (tmp_path / "tw_009816_norm.csv").write_text("2026-10-28,1,16.1,16.2,16.0,16.17\n2026-10-29,1,16.1,16.2,16.0,16.02\n",
                                                 encoding="utf-8")
    (tmp_path / "tw_00981A_norm.csv").write_text("2026-10-28,1,28.6,28.7,28.5,28.65\n2026-10-29,1,28,28,27.8,27.87\n",
                                                 encoding="utf-8")
    (tmp_path / "calendar.json").write_text(json.dumps({"tw_market": {"closed": ["2026-10-26", "2026-12-25"]}}),
                                            encoding="utf-8")
    return tmp_path


def run(data, holdings, trades_rows, today):
    t = trades_rows if isinstance(trades_rows, dict) else {"values": [TRADE_HEAD] + trades_rows}
    d = dt.date.fromisoformat(today)
    return dp.compute(holdings, t, d, dp.prices(data, d), dp.closed_days(data))


def test_ledger_october(data):
    o = run(data, LEDGER_HOLD, LEDGER_TRADES, "2026-10-30")
    assert (o["month"], o["should_invest"], o["invested"], o["is_invested"]) == ("2026-10", 3000, 4255, True)
    assert o["holdings"]["009816"] == {"shares": 979.0, "price": 16.02, "price_source": "收盤 2026-10-29", "value": 15684}
    assert o["holdings"]["00981A"]["value"] == round(101 * 27.87)
    assert o["ratio_pct"] == {"009816": 84.78, "00981A": 15.22} and o["deviation_pp"] == 4.78
    assert not o["needs_rebalance"] and o["underweight"] == "00981A" and o["is_check_month"]
    assert o["plan"] == {"mode": "normal", "amounts": {"009816": 2400, "00981A": 600}, "continued": False, "since": None,
                         "note": "照 80／20"}
    assert o["bought_by_code"] == {"009816": 1269, "00981A": 2986}
    assert o["remaining_plan"] == {"009816": 1131, "00981A": 0}
    assert o["next_check"] == "2027-04-06" and o["streak_months"] == 1 and o["streak_list"] == ["2026-10"]
    assert o["is_last_trading_day"] and o["last_trading_day"] == "2026-10-30" and not o["remind_not_invested"]
    assert o["off_plan_buys"] == [] and o["warnings"] == []


def test_twd_amount_fallbacks():
    tr = dp.trades({"values": [TRADE_HEAD,
                               trade("2026-11-07", "009816", 100, 16.2, twd="1,621"),
                               trade("2026-11-08", "009816", 50, 16.0, settle="801.00"),
                               trade("2026-11-09", "00981A", 20, 28.0)]})
    assert [(t["twd"], t["twd_source"]) for t in tr] == [(1621.0, "台幣金額"), (801.0, "交割金額"), (560, "股數×成交價")]


def test_not_invested_mid_month(data):
    o = run(data, LEDGER_HOLD, LEDGER_TRADES["values"][1:] + [trade("2026-11-07", "009816", 60, 16.5, twd="991")],
            "2026-11-20")
    assert (o["invested"], o["is_invested"], o["remind_not_invested"]) == (991, False, False)
    assert o["remaining_plan"] == {"009816": 1409, "00981A": 600}
    assert o["streak_months"] == 1 and o["streak_list"] == ["2026-10"]   # 本月還沒結束：從上個月往前數


def test_last_trading_day_reminder_and_holiday(data):
    cal = {"tw_market": {"closed": ["2026-11-30"]}}                       # 11/30（一）休市 → 最後交易日 11/27（五）
    (data / "calendar.json").write_text(json.dumps(cal), encoding="utf-8")
    o = run(data, LEDGER_HOLD, [trade("2026-11-07", "009816", 60, 16.5, twd="991")], "2026-11-27")
    assert o["last_trading_day"] == "2026-11-27" and o["is_last_trading_day"] and o["remind_not_invested"]
    o = run(data, LEDGER_HOLD, [trade("2026-11-07", "009816", 60, 16.5, twd="991")], "2026-11-30")
    assert not o["is_trading_day"] and not o["is_last_trading_day"] and not o["remind_not_invested"]
    assert o["streak_months"] == 0                                        # 本月已結束、沒有投入


def test_month_end_on_weekend():
    assert dp.last_trading_day(2026, 10, set()) == dt.date(2026, 10, 30)  # 10/31 是週六
    assert dp.last_trading_day(2026, 5, set()) == dt.date(2026, 5, 29)    # 5/30、31 週末
    assert dp.last_trading_day(2026, 12, {"2026-12-31"}) == dt.date(2026, 12, 30)


def test_plan_day_and_deposit_day(data):
    assert dp.plan_day(2026, 12) == dt.date(2026, 12, 7)                  # 12/6 是週日
    assert dp.plan_day(2026, 11) == dt.date(2026, 11, 6)
    o = run(data, LEDGER_HOLD, LEDGER_TRADES, "2026-12-06")               # 週日：還不是入金日
    assert not o["is_plan_day"] and not o["is_deposit_day"] and o["deposit_day"] == "2026-12-07"
    o = run(data, LEDGER_HOLD, LEDGER_TRADES, "2026-12-07")
    assert o["is_plan_day"] and o["is_deposit_day"] and o["deposit_day"] == "2026-12-07"
    o = run(data, LEDGER_HOLD, LEDGER_TRADES, "2026-11-06")
    assert o["is_plan_day"] and o["is_deposit_day"]


# 入金日遇假日順延（2026-12-16）。2026 年的休市日照 calendar.json；2027 年的是測試用的假休市日。和 tests/web/discipline.html 同一組案例
CAL = {"tw_market": {
    "closed": ["2026-02-12", "2026-02-13", "2026-02-16", "2026-02-17", "2026-02-18", "2026-02-19", "2026-02-20", "2026-04-03",
               "2026-04-06", "2026-10-09", "2026-12-25", "2027-01-06", "2027-02-04", "2027-02-05", "2027-02-08", "2027-02-09",
               "2027-02-10"],
    "entries": [{"date": "2026-02-12", "name": "市場無交易，僅辦理結算交割作業", "trading": False},
                {"date": "2026-02-13", "name": "市場無交易，僅辦理結算交割作業", "trading": False},
                {"date": "2026-04-06", "name": "兒童節及民族掃墓節", "trading": False}]}}


@pytest.fixture
def holidays(tmp_path):
    (tmp_path / "calendar.json").write_text(json.dumps(CAL, ensure_ascii=False), encoding="utf-8")
    return dp.holiday_days(tmp_path)


def test_holiday_days_exclude_settlement_only(holidays, tmp_path):
    assert "2026-04-06" in holidays and "2026-02-16" in holidays
    assert "2026-02-12" not in holidays and "2026-02-13" not in holidays
    assert {"2026-02-12", "2026-02-13"} <= dp.closed_days(tmp_path)       # 最後交易日仍然把它們當休市


@pytest.mark.parametrize("ym,want", [((2026, 11), "2026-11-06"),          # 6 日是平日
                                     ((2026, 12), "2026-12-07"),          # 週日
                                     ((2027, 3), "2027-03-08"),           # 週六
                                     ((2026, 4), "2026-04-07"),           # 6 日是休市日（補假）
                                     ((2027, 1), "2027-01-07"),           # 跨年後的 6 日休市
                                     ((2027, 2), "2027-02-11")])          # 春節連假
def test_deposit_date(holidays, ym, want):
    assert dp.deposit_date(*ym, holidays).isoformat() == want
    assert dp.plan_day(*ym, holidays).isoformat() == want


def test_deposit_date_without_calendar(tmp_path):
    none = dp.holiday_days(tmp_path)                                      # 讀不到 calendar.json
    assert none == set()
    assert dp.deposit_date(2027, 2, none).isoformat() == "2027-02-08"     # 只順延週末
    assert dp.deposit_date(2026, 4, none).isoformat() == "2026-04-06"


@pytest.mark.parametrize("today,want", [("2026-04-06", "2026-04-07"), ("2026-04-07", "2026-04-07"), ("2026-04-08", "2026-10-06"),
                                        ("2026-10-07", "2027-04-06")])
def test_next_check_with_holidays(holidays, today, want):
    assert dp.next_check(dt.date.fromisoformat(today), holidays).isoformat() == want


def test_compute_uses_holidays(data, holidays):
    t = {"values": [TRADE_HEAD]}
    for today, is_day in (("2026-04-06", False), ("2026-04-07", True)):
        d = dt.date.fromisoformat(today)
        o = dp.compute(LEDGER_HOLD, t, d, dp.prices(data, d), dp.closed_days(data), holidays=holidays)
        assert (o["deposit_day"], o["plan_day"], o["is_deposit_day"], o["is_plan_day"], o["next_check"]) == \
            ("2026-04-07", "2026-04-07", is_day, is_day, "2026-04-07")


@pytest.mark.parametrize("today,want", [("2026-04-06", "2026-04-06"), ("2026-07-01", "2026-10-06"),
                                        ("2026-10-07", "2027-04-06"), ("2026-01-02", "2026-04-06")])
def test_next_check(today, want):
    assert dp.next_check(dt.date.fromisoformat(today)).isoformat() == want


def test_check_month_over_threshold_rebalances(data):
    h = hold(("009816", 1000), ("00981A", 50))       # 16,020 對 1,394：核心 92%
    o = run(data, h, [], "2027-04-06")
    assert o["needs_rebalance"] and o["underweight"] == "00981A" and o["is_check_month"]
    assert o["plan"]["mode"] == "rebalance" and o["plan"]["amounts"] == {"009816": 0, "00981A": 3000}
    assert "全部補 00981A" in o["plan"]["note"]


def test_check_month_core_underweight(data):
    h = hold(("009816", 500), ("00981A", 200))       # 8,010 對 5,574：核心 59%
    o = run(data, h, [], "2026-10-12")
    assert o["deviation_pp"] < -5 and o["underweight"] == "009816"
    assert o["plan"]["amounts"] == {"009816": 3000, "00981A": 0}


def test_over_threshold_outside_check_month_keeps_80_20(data):
    h = hold(("009816", 1000), ("00981A", 50))
    o = run(data, h, [], "2026-11-10")
    assert o["needs_rebalance"] and not o["is_check_month"]
    assert o["plan"]["mode"] == "normal" and o["plan"]["amounts"] == {"009816": 2400, "00981A": 600}
    assert "不在檢查月" in o["plan"]["note"] and "2027-04-06" in o["plan"]["note"]


def test_exactly_threshold_is_not_over(data):
    h = hold(("009816", 1000), ("00981A", 1))
    o = dp.compute(h, {"values": [TRADE_HEAD]}, dt.date(2026, 10, 12), {"009816": (85.0, "x"), "00981A": (1500.0, "x")},
                   set())                            # 85,000 對 1,500 → 98.27%（超過）
    assert o["needs_rebalance"]
    o = dp.compute(hold(("009816", 85), ("00981A", 15)), {"values": [TRADE_HEAD]}, dt.date(2026, 10, 12),
                   {"009816": (10.0, "x"), "00981A": (10.0, "x")}, set())   # 85% → 偏離 5.00，不算超過
    assert o["deviation_pp"] == 5.0 and not o["needs_rebalance"] and o["plan"]["mode"] == "normal"


def test_intraday_price_preferred_when_today(data):
    (data / "intraday.json").write_text(json.dumps({"quotes": {
        "009816": {"data_date": "2026-10-30", "time": "2026-10-30 11:19:40", "price": 16.3, "price_field": "z",
                   "is_today": True},
        "00981A": {"data_date": "2026-10-29", "time": "2026-10-29 13:30:00", "price": 27.0, "price_field": "z",
                   "is_today": False}}}), encoding="utf-8")
    px = dp.prices(data, dt.date(2026, 10, 30))
    assert px["009816"] == (16.3, "盤中 11:19（z）") and px["00981A"] == (27.87, "收盤 2026-10-29")


def test_off_plan_buys_and_us_ignored(data):
    rows = [trade("2026-11-07", "0050", 10, 60.0, twd="601"), trade("2026-11-08", "009816", 100, 16.0, twd="1,601"),
            trade("2026-11-09", "VOO", 0.1, 700, market="美股", settle="70.00")]
    o = run(data, LEDGER_HOLD, rows, "2026-11-20")
    assert o["invested"] == 2202 and o["off_plan_buys"] == [{"date": "2026-11-07", "code": "0050", "twd": 601.0}]


def test_missing_price_warns(data):
    (data / "tw_00981A_norm.csv").unlink()
    o = run(data, LEDGER_HOLD, LEDGER_TRADES, "2026-10-30")
    assert o["ratio_pct"] == {"009816": None, "00981A": None} and o["deviation_pp"] is None
    assert o["warnings"] == ["00981A 沒有價格"] and "價格不足" in dp.brief(o)


def test_cli(data, tmp_path):
    hf, tf, out = tmp_path / "h.json", tmp_path / "t.json", tmp_path / "d.json"
    hf.write_text(json.dumps(LEDGER_HOLD, ensure_ascii=False), encoding="utf-8")
    tf.write_text(json.dumps(LEDGER_TRADES, ensure_ascii=False), encoding="utf-8")
    p = subprocess.run([sys.executable, str(ENGINE / "discipline.py"), "--holdings", str(hf), "--trades", str(tf),
                        "--data", str(data), "--today", "2026-10-30", "--out", str(out), "--brief"], capture_output=True)
    assert p.returncode == 0, p.stderr.decode("utf-8", "replace")
    text = p.stdout.decode("utf-8")
    assert "【本月紀律】2026-10：應投入 3,000（CONFIG（沒有給 --dca）），已投入 4,255（≥ 2,700，已完成）" in text
    assert "其中定投 3,000、自主加碼 1,255" in text
    assert "偏離 +4.78 個百分點" in text and "【下次檢查】2027-04-06；連續投入 1 個月" in text
    assert "是當月最後一個交易日" in text
    o = json.loads(out.read_text(encoding="utf-8"))
    assert o["config"]["target_pct"] == {"009816": 80, "00981A": 20} and o["invested"] == 4255


def test_config_constants():
    c = dp.CONFIG
    assert (c["core"], c["satellite"], c["deposit_day"], c["monthly"], c["check_months"], c["threshold_pp"],
            c["invested_min"], c["market"]) == ("009816", "00981A", 6, 3000, [4, 10], 5, 2700, "台股")
    assert c["first_check"] == "2027-04"


# 帳本「定投金額」分頁（2026-11-05 建立；E、F 欄是公式）。表頭照帳本實際的字樣（2026-11-06 測試排程讀回）
DCA_HEAD = ["生效月份", "每月定投（NT$）", "設定日期", "備註", "這段期間入金次數", "這段期間入金合計（NT$）"]


def dca(*rows):
    return {"values": [DCA_HEAD] + [[m, a, "2026-11-05", "", "", ""] for m, a in rows]}


def test_dca_list_and_for():
    d = dp.dca_list({"values": [DCA_HEAD, ["2026-11", "3,000"], ["2027/1", "5000"], ["", "100"], ["2026-12", ""],
                                ["說明", "1"]]})
    assert d == [("2026-11", 3000.0), ("2027-01", 5000.0)]
    assert [dp.dca_for(d, m) for m in ("2026-10", "2026-11", "2026-12", "2027-01", "2027-06")] == [3000, 3000, 3000, 5000, 5000]
    assert dp.dca_for([], "2026-11") == 3000 and dp.dca_list(None) == [] and dp.dca_list({}) == []
    assert (dp.min_for(3000), dp.min_for(5000), dp.min_for(2000)) == (2700, 4500, 1800)


def test_dca_changes_plan_threshold_and_extra(data):
    t = {"values": [TRADE_HEAD, trade("2026-12-08", "009816", 200, 16, twd="3,200"),
                    trade("2026-12-08", "00981A", 30, 28, twd="840")]}
    d = dt.date(2026, 12, 10)
    o = dp.compute(LEDGER_HOLD, t, d, dp.prices(data, d), dp.closed_days(data), dca(("2026-11", "3000"), ("2026-12", "5000")))
    assert (o["should_invest"], o["invested_min"], o["invested"], o["is_invested"]) == (5000, 4500, 4040, False)
    assert o["plan"]["amounts"] == {"009816": 4000, "00981A": 1000} and o["dca_source"] == "帳本「定投金額」"
    assert (o["dca_part"], o["extra"], o["next_month_dca"]) == (4040, 0, 5000)
    assert "應投入 5,000（帳本「定投金額」），已投入 4,040（未達 4,500）" in dp.brief(o)
    # 同樣的交易在 3,000 的月份：已投入，超過的 1,040 是自主加碼；下個月改 5,000 時 brief 會寫
    o = dp.compute(LEDGER_HOLD, t, d, dp.prices(data, d), dp.closed_days(data), dca(("2026-11", "3000"), ("2027-01", "5000")))
    assert (o["should_invest"], o["is_invested"], o["dca_part"], o["extra"], o["next_month_dca"]) == (3000, True, 3000, 1040, 5000)
    assert "其中定投 3,000、自主加碼 1,040；下個月定投 5,000" in dp.brief(o)


def test_dca_streak_uses_each_month_amount(data):
    # 11 月定投 3,000 買 2,800（≥ 2,700 算已投入）；12 月改 5,000，買 4,600（≥ 4,500）；1 月改 2,000，買 1,900（≥ 1,800）
    rows = [trade("2026-11-06", "009816", 1, 1, twd="2800"), trade("2026-12-07", "009816", 1, 1, twd="4600"),
            trade("2027-01-06", "009816", 1, 1, twd="1900")]
    t = {"values": [TRADE_HEAD] + rows}
    d = dt.date(2027, 1, 20)
    table_ = dca(("2026-11", "3000"), ("2026-12", "5000"), ("2027-01", "2000"))
    o = dp.compute(LEDGER_HOLD, t, d, dp.prices(data, d), dp.closed_days(data), table_)
    assert (o["streak_months"], o["streak_list"]) == (3, ["2027-01", "2026-12", "2026-11"])
    # 12 月改成 6,000 時 4,600 不到 5,400：連續只算 1 月
    table_ = dca(("2026-11", "3000"), ("2026-12", "6000"), ("2027-01", "2000"))
    o = dp.compute(LEDGER_HOLD, t, d, dp.prices(data, d), dp.closed_days(data), table_)
    assert (o["streak_months"], o["streak_list"]) == (1, ["2027-01"])


def test_dca_cli_missing_file_falls_back(data, tmp_path):
    hf, tf = tmp_path / "h.json", tmp_path / "t.json"
    hf.write_text(json.dumps(LEDGER_HOLD, ensure_ascii=False), encoding="utf-8")
    tf.write_text(json.dumps(LEDGER_TRADES, ensure_ascii=False), encoding="utf-8")
    base = [sys.executable, str(ENGINE / "discipline.py"), "--holdings", str(hf), "--trades", str(tf), "--data", str(data),
            "--today", "2026-11-10"]
    p = subprocess.run(base + ["--dca", str(tmp_path / "nope.json")], capture_output=True)
    assert p.returncode == 0, p.stderr.decode("utf-8", "replace")
    o = json.loads(p.stdout.decode("utf-8"))
    assert o["should_invest"] == 3000 and o["dca_source"].startswith("CONFIG（帳本") and o["warnings"]
    df = tmp_path / "dca.json"
    df.write_text(json.dumps(dca(("2026-11", "4000")), ensure_ascii=False), encoding="utf-8")
    p = subprocess.run(base + ["--dca", str(df), "--brief"], capture_output=True)
    assert p.returncode == 0 and "應投入 4,000（帳本「定投金額」）" in p.stdout.decode("utf-8")


def test_dca_real_ledger_shape():
    # 11/06 測試排程用 get_values 讀回的「定投金額」分頁（逐字）
    real = {"range": "'定投金額'!A1:F200", "values": [
        ["生效月份", "每月定投（NT$）", "設定日期", "備註", "這段期間入金次數", "這段期間入金合計（NT$）"],
        ["2026-11", "3,000", "2026-11-05", "初始值（原本設定分頁的每月入金）", "1", "3,000"]]}
    assert dp.dca_list(real) == [("2026-11", 3000)]
    o = dp.compute(LEDGER_HOLD, LEDGER_TRADES, dt.date(2026, 11, 6), {"009816": (14.53, "x"), "00981A": (23.05, "x")}, set(), real)
    assert (o["dca_source"], o["should_invest"], o["warnings"]) == ("帳本「定投金額」", 3000, [])


def test_reversal_pairs_removed():
    """交易紀錄讀到 R「更正」欄時，沖銷列和被沖的那列一起拿掉（跟網站 data.js 同一套）；沒有這欄時負數照樣抵掉。"""
    head = TRADE_HEAD + ["成交時間", "交易稅", "請求編號", "更正"]
    rows = [trade("2026-11-05", "009816", 100, 14.7, twd="1,471") + ["", "0", "", ""],          # 第 2 列
            trade("2026-11-06", "009816", 10, 14.9, twd="149") + ["", "0", "w-1", "已被第 4 列沖銷"],  # 第 3 列
            trade("2026-11-06", "009816", -10, 14.9, twd="-149") + ["", "0", "w-2", "沖銷第 3 列（記錯股數）"]]  # 第 4 列
    tr = dp.trades({"values": [head] + rows})
    assert [(t["date"], t["twd"]) for t in tr] == [("2026-11-05", 1471.0)]
    # 只讀 A1:N（沒有更正欄）：三列都在，合計一樣
    tr_n = dp.trades({"values": [TRADE_HEAD] + [r[:14] for r in rows]})
    assert len(tr_n) == 3 and sum(t["twd"] for t in tr_n) == sum(t["twd"] for t in tr)


def test_reversal_with_blank_rows_keeps_row_numbers():
    """中間有空白列時列號照試算表算（get_values 會回傳空的列）。"""
    head = TRADE_HEAD + ["成交時間", "交易稅", "請求編號", "更正"]
    rows = [trade("2026-11-05", "00981A", 40, 23.72, twd="949") + ["", "0", "", ""],   # 第 2 列
            [],                                                                    # 第 3 列（空白）
            trade("2026-11-06", "00981A", 5, 23.0, twd="116") + ["", "0", "w-1", "已被第 5 列沖銷"],   # 第 4 列
            trade("2026-11-06", "00981A", -5, 23.0, twd="-116") + ["", "0", "w-2", "沖銷第 4 列"]]    # 第 5 列
    tr = dp.trades({"values": [head] + rows})
    assert [t["twd"] for t in tr] == [949.0]


# ── 檢查後繼續補足（docs/PIVOT.md 第 12 節）：和網站 tests/web/discipline.html 讀同一份資料 ──
CONTINUE = json.loads((ENGINE.parent / "tests" / "fixtures" / "discipline_continue.json").read_text(encoding="utf-8"))["cases"]


def continue_inputs(case):
    holdings = hold(*case["hold"].items())
    rows = [[t["date"], "台股", t["code"], t["side"], "" if t["shares"] is None else str(t["shares"]), "10", "TWD", "", "", "",
             "" if t["shares"] is None else str(t["shares"] * 10), "是", "", ""] for t in case["trades"]]
    d = dt.date.fromisoformat(case["today"])
    hist = None if case["bars"] is None else {c: [tuple(r) for r in case["bars"][c]] for c in dp.CODES}
    px = ({c: (float(v), "x") for c, v in case["price"].items()} if case["bars"] is None
          else {c: (dp.close_on(hist[c], d), "x") for c in dp.CODES})
    return holdings, {"values": [TRADE_HEAD] + rows}, d, px, hist


@pytest.mark.parametrize("case", CONTINUE, ids=[f"{i}" for i in range(len(CONTINUE))])
def test_continue_rebalance_cases(case):
    holdings, trades_obj, d, px, hist = continue_inputs(case)
    o = dp.compute(holdings, trades_obj, d, px, set(), None, hist)
    want = case["expect"]
    assert o["plan"]["mode"] == want["mode"], case["name"]
    assert (o["plan"]["continued"], o["plan"]["since"]) == (want["continued"], want["since"]), case["name"]
    assert o["warnings"] == want["warnings"], case["name"]
    if want["mode"] == "rebalance":
        assert o["plan"]["amounts"] == {c: (3000 if c == want["under"] else 0) for c in dp.CODES}
    else:
        assert o["plan"]["amounts"] == {"009816": 2400, "00981A": 600}
    if want["continued"]:
        assert f"繼續補：{want['since']} 檢查時偏離 {want['devCheck']:+.2f} 個百分點，之後還沒回到 ±5 內" in o["plan"]["note"]
    if "noteHas" in want:
        assert want["noteHas"] in o["plan"]["note"]


def test_continue_helpers():
    assert [dp.last_check_before(m) for m in ("2026-11", "2027-01", "2027-03", "2027-05", "2027-09", "2027-10", "2027-04")] \
        == ["2026-10", "2026-10", "2026-10", "2027-04", "2027-04", "2027-04", "2026-10"]
    hold_ = {"009816": 100.0, "00981A": 10.0}
    tr = dp.trades({"values": [TRADE_HEAD, trade("2026-11-10", "009816", 30, 10, twd="300"),
                               trade("2026-11-12", "009816", 5, 10, side="賣出", twd="50"),
                               trade("2026-11-12", "VOO", 1, 10, market="美股", settle="10")]})
    d = dt.date
    assert dp.shares_on("009816", d(2026, 11, 9), hold_, tr) == 75          # 現在 100 − 買 30 ＋ 賣 5
    assert dp.shares_on("009816", d(2026, 11, 10), hold_, tr) == 105        # 當天的買進算在當天收盤後
    assert dp.shares_on("009816", d(2026, 11, 12), hold_, tr) == 100
    assert dp.close_on([("2026-11-02", 10.0), ("2026-11-06", 11.0)], d(2026, 11, 5)) == 10.0
    assert dp.close_on([("2026-11-02", 10.0)], d(2026, 11, 1)) is None


def test_continue_cli_uses_history(tmp_path):
    """--data 目錄的日線收盤歷史會餵給 compute()：命令列的結果跟直接呼叫一樣。"""
    case = CONTINUE[0]   # 檢查月（4 月）觸發後一直補
    holdings, trades_obj, d, px, hist = continue_inputs(case)
    for code in dp.CODES:
        (tmp_path / f"tw_{code}_norm.csv").write_text("\n".join(f"{day},1,{c},{c},{c},{c}" for day, c in hist[code]) + "\n",
                                                      encoding="utf-8")
    (tmp_path / "calendar.json").write_text(json.dumps({"tw_market": {"closed": []}}), encoding="utf-8")
    hf, tf = tmp_path / "h.json", tmp_path / "t.json"
    hf.write_text(json.dumps(holdings, ensure_ascii=False), encoding="utf-8")
    tf.write_text(json.dumps(trades_obj, ensure_ascii=False), encoding="utf-8")
    p = subprocess.run([sys.executable, str(ENGINE / "discipline.py"), "--holdings", str(hf), "--trades", str(tf), "--data",
                        str(tmp_path), "--today", case["today"], "--brief"], capture_output=True)
    assert p.returncode == 0, p.stderr.decode("utf-8", "replace")
    text = p.stdout.decode("utf-8")
    assert "繼續補：2027-04 檢查時偏離 +13.75 個百分點，之後還沒回到 ±5 內，入金全部補 00981A" in text
