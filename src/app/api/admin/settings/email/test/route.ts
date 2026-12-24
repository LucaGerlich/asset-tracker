import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import { sendEmail } from "@/lib/email";
import { logger } from "@/lib/logger";
import { emailTestSchema, validateBody } from "@/lib/validation";

export async function POST(req: Request) {
  try {
    await requireSuperAdmin();

    const data = validateBody(emailTestSchema, await req.json());
    if (data instanceof NextResponse) return data;
    const { email } = data;

    if (!email) {
      return NextResponse.json(
        { error: "Email address is required" },
        { status: 400 },
      );
    }

    const result = await sendEmail({
      to: email,
      subject: "Asset Tracker - Test Email",
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h2 style="color: #333;">Email Configuration Test</h2>
          <p>This is a test email from your Asset Tracker application.</p>
          <p>If you received this email, your email configuration is working correctly!</p>
          <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;" />
          <p style="color: #666; font-size: 12px;">
            Sent at: ${new Date().toLocaleString()}
          </p>
        </div>
      `,
    });

    if (result.success) {
      return NextResponse.json({ success: true, messageId: result.messageId });
    } else {
      return NextResponse.json(
        { success: false, error: result.error },
        { status: 400 },
      );
    }
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("POST /api/admin/settings/email/test error", { error });
    return NextResponse.json(
      { success: false, error: "Failed to send test email" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
