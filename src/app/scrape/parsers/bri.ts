import puppeteer from 'puppeteer-core';
import chromium from '@sparticuz/chromium';

export async function parseBRI(): Promise<{ bank: string; rates: Record<string, { buy: number; sell: number }> }> {
    const browser = await puppeteer.launch({
        args: [
            ...(chromium.args || []),
            '--disable-blink-features=AutomationControlled',
            '--disable-dev-shm-usage',
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-web-security',
            '--disable-features=site-per-process',
            '--enable-features=NetworkService,NetworkServiceInProcess',
            '--window-size=1920,1080',
        ],
        executablePath: await chromium.executablePath(),
        headless: true,
        defaultViewport: { width: 1920, height: 1080 },
    });

    try {
        const page = await browser.newPage();

        await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36');

        await page.setExtraHTTPHeaders({
            'Referer': 'https://www.google.com/',
            'Accept-Language': 'en-US,en;q=0.9,id;q=0.8',
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Connection': 'keep-alive',
            'Cache-Control': 'no-cache',
        });

        await page.evaluateOnNewDocument(() => {
            Object.defineProperty(navigator, 'webdriver', { get: () => false });
        });

        type ListTableItem = {
            currency?: string;
            buyRateERate?: string;
            sellRateERate?: string;
        };

        const loadAndExtract = async (url: string) => {
            const response = await page.goto(url, {
                waitUntil: 'domcontentloaded',
            });

            await page.waitForFunction(() => {
                return Array.from(document.querySelectorAll('script')).some(
                    s => s.textContent?.includes('listTable') && s.textContent?.includes('buyRateERate')
                );
            }, { timeout: 10000 }).catch(() => null);

            const scriptTexts = await page.evaluate(() => {
                return Array.from(document.querySelectorAll('script'))
                    .map(s => s.textContent || '')
                    .filter(text => text.includes('listTable'));
            });

            for (const text of scriptTexts) {
                const match =
                    text.match(/\\"listTable\\":(\[[\s\S]*?\])(?=,\\"listCurrency\\")/) ??
                    text.match(/\\"listTable\\":(\[[^\]]*\])/);

                if (!match) continue;

                try {
                    const parsed = JSON.parse(match[1].replace(/\\"/g, '"')) as unknown;
                    if (Array.isArray(parsed) && parsed.length > 0) {
                        return { listTable: parsed as ListTableItem[], response };
                    }
                } catch {
                    // Try next matching script block
                }
            }

            return { listTable: [] as ListTableItem[], response };
        };

        let result = await loadAndExtract('https://bri.co.id/web/guest/kurs-detail');
        if (result.listTable.length === 0) {
            result = await loadAndExtract('https://bri.co.id/web/guest/id/kurs-detail');
        }

        const exchangeRates: Record<string, { buy: number; sell: number }> = {};

        result.listTable.forEach(item => {
            const currency = item.currency?.trim();
            const buy = parseFloat(item.buyRateERate ?? '');
            const sell = parseFloat(item.sellRateERate ?? '');

            if (currency && Number.isFinite(buy) && Number.isFinite(sell) && buy > 0 && sell > 0) {
                exchangeRates[currency] = { buy, sell };
            }
        });

        if (Object.keys(exchangeRates).length === 0) {
            const status = result.response?.status() ?? 'unknown';
            const finalUrl = page.url();
            const { title, snippet } = await page.evaluate(() => {
                const listTableScript = Array.from(document.querySelectorAll('script'))
                    .map(s => s.textContent || '')
                    .find(t => t.includes('listTable'));
                const source = listTableScript
                    ? listTableScript.slice(Math.max(0, listTableScript.indexOf('listTable') - 20))
                    : (document.body?.textContent ?? '');
                return {
                    title: document.title?.trim() ?? '',
                    snippet: source.replace(/\s+/g, ' ').trim().slice(0, 300),
                };
            });
            throw new Error(`BRI rates empty (status=${status}, url=${finalUrl}, title="${title}", snippet="${snippet}")`);
        }

        return { bank: "bri.co.id", rates: exchangeRates };
    } finally {
        await browser.close();
    }
}