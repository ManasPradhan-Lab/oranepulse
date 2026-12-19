import "server-only";
// Outgoing email. With SMTP_URL set (e.g. smtp://user:pass@smtp.example.com:587) mail is sent through it;
// without it (local dev) the message is printed to the server log, so OTP codes can be read there.
import nodemailer from "nodemailer";

export type Mail = { to: string; subject: string; text: string; cc?: string };

let transport: ReturnType<typeof nodemailer.createTransport> | null = null;

export async function sendMail(m: Mail) {
  const url = process.env.SMTP_URL;
  if (!url) {
    console.info(`[mail:dev] to=${m.to}${m.cc ? ` cc=${m.cc}` : ""} subject="${m.subject}"\n${m.text}`);
    return { delivered: false };
  }
  transport ??= nodemailer.createTransport(url);
  await transport.sendMail({ from: process.env.MAIL_FROM || "Orane Pulse <no-reply@localhost>", ...m });
  return { delivered: true };
}
