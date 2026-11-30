"""
Generates a bank / M-Pesa style PDF statement from summary_core.statement().
Pure Python (fpdf2) so it works on the server, Windows, and Android.
"""

from datetime import date, datetime
from fpdf import FPDF

import summary_core


def _safe(text) -> str:
    return str(text or "").encode("latin-1", "replace").decode("latin-1")


def _money(value: float) -> str:
    if abs(value - round(value)) < 0.005:
        return f"Ksh {value:,.0f}"
    return f"Ksh {value:,.2f}"


class _StatementPDF(FPDF):
    def __init__(self, username: str, period: str):
        super().__init__(orientation="P", unit="mm", format="A4")
        self.username = _safe(username)
        self.period = _safe(period)
        self.set_auto_page_break(auto=True, margin=16)

    def header(self):
        self.set_fill_color(66, 135, 245)
        self.rect(0, 0, 210, 4, "F")
        self.set_y(10)
        self.set_font("Helvetica", "B", 15)
        self.cell(0, 7, "Home Manager - Expenditure Statement", new_x="LMARGIN", new_y="NEXT")
        self.set_font("Helvetica", "", 9)
        self.set_text_color(90, 90, 90)
        self.cell(
            0, 5,
            f"Account: {self.username}   |   Period: {self.period}   |   "
            f"Generated: {datetime.now().strftime('%d %b %Y %H:%M')}",
            new_x="LMARGIN", new_y="NEXT",
        )
        self.set_text_color(0, 0, 0)
        self.ln(3)

    def footer(self):
        self.set_y(-12)
        self.set_font("Helvetica", "", 8)
        self.set_text_color(120, 120, 120)
        self.cell(0, 6, f"Page {self.page_no()}/{{nb}}", align="C")


def build_statement_pdf(
    username: str,
    data: dict,
    start: date | None = None,
    end: date | None = None,
) -> bytes:
    stmt = summary_core.statement(data, start=start, end=end)
    period = f"{stmt['start']} to {stmt['end']}" if stmt["start"] and stmt["end"] else "All recorded dates"

    pdf = _StatementPDF(username, period)
    pdf.alias_nb_pages()
    pdf.add_page()

    pdf.set_fill_color(242, 246, 253)
    pdf.set_font("Helvetica", "B", 10)
    pdf.cell(63, 8, f"Transactions: {stmt['count']}", border=1, fill=True)
    pdf.cell(63, 8, f"Total Spent: {_money(stmt['total'])}", border=1, fill=True)
    pdf.cell(64, 8, f"Undated omitted: {stmt['undated']}", border=1, fill=True, new_x="LMARGIN", new_y="NEXT")
    pdf.ln(4)

    widths = [10, 22, 20, 62, 14, 20, 21, 21]
    headers = ["#", "Date", "Ref", "Item / Store", "Qty", "Unit", "Amount", "Running"]
    aligns = ["R", "L", "L", "L", "R", "R", "R", "R"]

    def draw_header():
        pdf.set_fill_color(31, 95, 207)
        pdf.set_text_color(255, 255, 255)
        pdf.set_font("Helvetica", "B", 8)
        for w, h, a in zip(widths, headers, aligns):
            pdf.cell(w, 7, h, border=1, align=a, fill=True)
        pdf.ln()
        pdf.set_text_color(0, 0, 0)

    draw_header()
    pdf.set_font("Helvetica", "", 8)

    if not stmt["rows"]:
        pdf.cell(sum(widths), 10, "No dated purchases in this period.", border=1, align="C", new_x="LMARGIN", new_y="NEXT")
    else:
        for idx, row in enumerate(stmt["rows"]):
            if pdf.get_y() > 268:
                pdf.add_page()
                draw_header()
                pdf.set_font("Helvetica", "", 8)
            fill = idx % 2 == 1
            if fill:
                pdf.set_fill_color(248, 249, 252)
            label = row["product"] + (f" ({row['store']})" if row["store"] else "")
            if len(label) > 38:
                label = label[:35] + "..."
            vals = [
                str(row["no"]),
                row["date"],
                row["ref"][:8],
                _safe(label),
                f"{row['qty']:g}",
                _money(row["unit_price"]),
                _money(row["total"]),
                _money(row["running"]),
            ]
            for w, v, a in zip(widths, vals, aligns):
                pdf.cell(w, 6, v, border="LRB", align=a, fill=fill)
            pdf.ln()

    if stmt["by_month"]:
        pdf.ln(5)
        pdf.set_font("Helvetica", "B", 10)
        pdf.cell(0, 6, "Monthly Totals", new_x="LMARGIN", new_y="NEXT")
        pdf.set_font("Helvetica", "", 9)
        for month, total in sorted(stmt["by_month"].items()):
            pdf.cell(35, 6, month, border=1)
            pdf.cell(45, 6, _money(total), border=1, align="R", new_x="LMARGIN", new_y="NEXT")

    return bytes(pdf.output())


def build_text_pdf(title: str, subtitle: str, sections: list[tuple[str, str]]) -> bytes:
    """Build a clean A4 PDF document for the Setup Guide or Privacy & Ad Policy."""
    pdf = FPDF(orientation="P", unit="mm", format="A4")
    pdf.set_auto_page_break(auto=True, margin=16)
    pdf.add_page()

    pdf.set_fill_color(0, 122, 255)
    pdf.rect(0, 0, 210, 4, "F")
    pdf.set_y(12)
    pdf.set_font("Helvetica", "B", 16)
    pdf.cell(0, 8, _safe(title), new_x="LMARGIN", new_y="NEXT")
    pdf.set_font("Helvetica", "", 9)
    pdf.set_text_color(95, 95, 95)
    pdf.cell(0, 5, _safe(subtitle), new_x="LMARGIN", new_y="NEXT")
    pdf.set_text_color(0, 0, 0)
    pdf.ln(4)

    for heading, body in sections:
        pdf.set_font("Helvetica", "B", 12)
        pdf.set_text_color(0, 90, 195)
        pdf.cell(0, 7, _safe(heading), new_x="LMARGIN", new_y="NEXT")
        pdf.set_text_color(20, 20, 20)
        pdf.set_font("Helvetica", "", 10)
        pdf.multi_cell(0, 5.5, _safe(body))
        pdf.ln(4)

    pdf.ln(2)
    pdf.set_font("Helvetica", "I", 8)
    pdf.set_text_color(110, 110, 110)
    pdf.cell(0, 5, _safe("© 2026 Maze Technologies Limited. All rights reserved."), align="C")

    return bytes(pdf.output())
