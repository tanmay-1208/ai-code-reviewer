import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { withRetry } from "@/lib/retry";
import { getOwnerId } from "@/lib/owner";
import { checkRateLimit } from "@/lib/rateLimit";
import { generateFix, MAX_FIX_CHARS, type FixIssue } from "@/lib/fix";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Ctx = { params: { id: string } };

// POST /api/review/:id/fix - suggest corrected code for one of this visitor's
// saved reviews. Nothing is stored; the fix is generated each time.
export async function POST(req: NextRequest, { params }: Ctx) {
  try {
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
    const rl = checkRateLimit(`fix:${ip}`, { limit: 10, windowMs: 60_000 });
    if (!rl.allowed) {
      return NextResponse.json(
        { error: `Too many requests. Please wait ${rl.retryAfterSec}s and try again.` },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
      );
    }

    const ownerId = getOwnerId(req);
    if (!ownerId) {
      return NextResponse.json({ error: "Review not found" }, { status: 404 });
    }

    const review = await withRetry(() =>
      prisma.review.findFirst({
        where: { id: params.id, ownerId },
        select: { rawCode: true, issues: true, language: true },
      })
    );
    if (!review) {
      return NextResponse.json({ error: "Review not found" }, { status: 404 });
    }

    if (review.rawCode.length > MAX_FIX_CHARS) {
      return NextResponse.json(
        {
          error: `This code is too long for the fix view (limit ${MAX_FIX_CHARS.toLocaleString("en-US")} characters). Review a smaller snippet.`,
        },
        { status: 400 }
      );
    }

    const fix = await generateFix(
      review.rawCode,
      (Array.isArray(review.issues) ? review.issues : []) as unknown as FixIssue[],
      review.language
    );
    return NextResponse.json({ original: review.rawCode, fixedCode: fix.fixedCode, changes: fix.changes });
  } catch (err) {
    console.error(err);
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
