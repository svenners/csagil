import { NextResponse, connection } from "next/server";
import { db } from "@/db";
import { sql } from "drizzle-orm";

export async function GET() {
  await connection();
  try {
    await db.execute(sql`SELECT 1`);
    return NextResponse.json({
      status: "ok",
      database: "connected",
      timestamp: new Date().toISOString(),
    });
  } catch (err: any) {
    console.error("Health check error:", err);
    return NextResponse.json(
      { status: "error", database: "disconnected", error: err.message },
      { status: 500 }
    );
  }
}
