import { NextResponse } from "next/server";
import { parseHSBC } from "../../../scrape/parsers/hsbc";

export async function GET() {
    try {
        const result = await parseHSBC();
        return NextResponse.json(result);
    } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        return NextResponse.json({ error: message }, { status: 500 });
    }
}
