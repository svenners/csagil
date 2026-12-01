import { NextResponse, connection } from "next/server";
import { destroyUserSession } from "@/lib/auth";

export async function POST() {
  await connection();
  try {
    await destroyUserSession();
    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error("Logout error:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
