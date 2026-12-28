import { NextResponse } from "next/server";
import puppeteer from "puppeteer-core";
import chromium from "@sparticuz/chromium";

const TARGET_URLS: Record<string, string> = {
    "kurs-converter": "https://www.btn.co.id/id/simulation/kurs-converter",
    "en-kurs-converter": "https://www.btn.co.id/en/simulation/kurs-converter",
    "en-simulation": "https://www.btn.co.id/en/Simulation",
};

export async function GET(req: Request) {
    const { searchParams } = new URL(req.url);
    const pageKey = searchParams.get("page") ?? "kurs-converter";
    const raw = searchParams.get("raw") === "1";
    const targetUrl = TARGET_URLS[pageKey] ?? TARGET_URLS["kurs-converter"];

    const browser = await puppeteer.launch({
        args: [
            ...(chromium.args || []),
            "--disable-blink-features=AutomationControlled",
            "--disable-dev-shm-usage",
            "--no-sandbox",
            "--disable-setuid-sandbox",
            "--disable-web-security",
            "--disable-features=site-per-process",
            "--enable-features=NetworkService,NetworkServiceInProcess",
            "--window-size=1920,1080",
        ],
        executablePath: await chromium.executablePath(),
        headless: true,
        defaultViewport: { width: 1920, height: 1080 },
    });

    try {
        const page = await browser.newPage();
        await page.setUserAgent(
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
        );
        await page.setExtraHTTPHeaders({
            Referer: "https://www.google.com/",
            "Accept-Language": "en-US,en;q=0.9,id;q=0.8",
            Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,image/apng,*/*;q=0.8",
            Connection: "keep-alive",
            "Cache-Control": "no-cache",
            "Upgrade-Insecure-Requests": "1",
        });
        await page.evaluateOnNewDocument(() => {
            Object.defineProperty(navigator, "webdriver", { get: () => false });
        });

        const response = await page.goto(targetUrl, {
            waitUntil: "domcontentloaded",
            timeout: 25000,
        });

        await page.waitForSelector("table tbody tr", { timeout: 10000 }).catch(() => null);

        const html = await page.content();

        if (raw) {
            return new Response(html, {
                headers: { "Content-Type": "text/html; charset=utf-8" },
            });
        }

        const inspection = await page.evaluate(() => {
            const oldSelectorEl = document.querySelector(
                ".conv-landing-kurs__desktop .table-kurs-valas table tbody"
            );
            const tables = Array.from(document.querySelectorAll("table")).map((table, index) => {
                const parents: string[] = [];
                let el: Element | null = table.parentElement;
                for (let i = 0; i < 4 && el; i++) {
                    const tag = el.tagName.toLowerCase();
                    const id = el.id ? `#${el.id}` : "";
                    const cls = el.className && typeof el.className === "string"
                        ? "." + el.className.trim().split(/\s+/).filter(Boolean).join(".")
                        : "";
                    parents.push(`${tag}${id}${cls}`);
                    el = el.parentElement;
                }
                const headers = Array.from(table.querySelectorAll("thead th, thead td")).map((c) =>
                    (c.textContent ?? "").replace(/\s+/g, " ").trim()
                );
                const bodyRows = Array.from(table.querySelectorAll("tbody tr"));
                const rows = bodyRows.map((tr) =>
                    Array.from(tr.querySelectorAll("th, td")).map((td) =>
                        (td.textContent ?? "").replace(/\s+/g, " ").trim()
                    )
                );
                const sampleRowHtml = bodyRows.slice(0, 2).map((tr) => tr.outerHTML);
                return {
                    index,
                    id: table.id,
                    className: table.className,
                    parents,
                    headers,
                    rowCount: bodyRows.length,
                    rows,
                    sampleRowHtml,
                };
            });

            return {
                title: document.title,
                hasOldSelector: Boolean(oldSelectorEl),
                oldSelectorRowCount: oldSelectorEl ? oldSelectorEl.querySelectorAll("tr").length : 0,
                tableCount: tables.length,
                tables,
                bodySnippet: (document.body?.innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 1500),
            };
        });

        return NextResponse.json({
            requestedUrl: targetUrl,
            finalUrl: page.url(),
            status: response?.status() ?? null,
            htmlLength: html.length,
            ...inspection,
        });
    } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        return NextResponse.json({ error: message, requestedUrl: targetUrl }, { status: 500 });
    } finally {
        await browser.close();
    }
}
