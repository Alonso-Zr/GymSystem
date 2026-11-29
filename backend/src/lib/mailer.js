import nodemailer from 'nodemailer';

const createTransporter = () => {
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!user || !pass || process.env.NODE_ENV === 'test') {
    return null;
  }

  const host = process.env.SMTP_HOST || 'smtp.gmail.com';
  const port = Number(process.env.SMTP_PORT || 587);

  return nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user, pass },
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 8000,
  });
};

const formatDateLima = (value) => {
  if (!value) return '-';
  return new Date(value).toLocaleDateString('es-PE', {
    timeZone: 'America/Lima',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
};

const sendViaResendApi = async ({ apiKey, from, to, subject, text, html }) => {
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: Array.isArray(to) ? to : [to],
      subject,
      text,
      html,
    }),
    signal: AbortSignal.timeout(6000),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Resend API error (${response.status}): ${errText}`);
  }

  const data = await response.json();
  return { sent: true, messageId: data?.id || null };
};

export const sendEmail = async ({ to, subject, text, html }) => {
  if (process.env.NODE_ENV === 'test') {
    return { sent: false, skipped: true };
  }

  const from = process.env.SMTP_FROM || process.env.SMTP_USER || 'StarkFit <no-reply@auth.hserver.uk>';
  const resendKey =
    process.env.RESEND_API_KEY ||
    ((process.env.SMTP_HOST?.includes('resend.com') || process.env.SMTP_USER === 'resend') &&
    process.env.SMTP_PASS?.startsWith('re_')
      ? process.env.SMTP_PASS
      : null);

  if (resendKey) {
    return sendViaResendApi({ apiKey: resendKey, from, to, subject, text, html });
  }

  const transporter = createTransporter();
  if (!transporter) {
    return { sent: false, skipped: true };
  }

  const info = await transporter.sendMail({ from, to, subject, text, html });
  return { sent: true, messageId: info.messageId };
};

export const sendComplaintReceiptEmail = async (complaint) => {
  const companyName = process.env.COMPANY_NAME || 'GymStark Perú S.A.C.';
  const dueFormatted = formatDateLima(complaint.due_date);

  return sendEmail({
    to: complaint.email,
    subject: `[${companyName}] Constancia de Hoja de Reclamación ${complaint.code}`,
    text:
      `Estimado(a) ${complaint.name},\n\n` +
      `Confirmamos el registro de su ${complaint.type} con código ${complaint.code}.\n` +
      `Detalle registrado: ${complaint.detail}\n` +
      `Plazo máximo de respuesta (15 días hábiles): ${dueFormatted}.\n\n` +
      `Atentamente,\n${companyName}`,
    html: `
      <div style="font-family: Arial, sans-serif; color: #1e293b; max-width: 600px;">
        <h2 style="color: #0f172a;">Constancia de Hoja de Reclamación</h2>
        <p>Estimado(a) <strong>${complaint.name}</strong>,</p>
        <p>Hemos registrado su <strong>${complaint.type}</strong> en nuestro Libro de Reclamaciones Virtual:</p>
        <ul>
          <li><strong>Código de seguimiento:</strong> ${complaint.code}</li>
          <li><strong>Fecha de registro:</strong> ${formatDateLima(complaint.created_at)}</li>
          <li><strong>Fecha límite de respuesta (15 días hábiles):</strong> ${dueFormatted}</li>
        </ul>
        <p><strong>Detalle:</strong> ${complaint.detail}</p>
        <p style="font-size: 13px; color: #475569;">
          Conforme al D.S. N° 011-2011-PCM y Ley N° 29571, recibirá una respuesta oficial a este correo dentro del plazo legal.
        </p>
      </div>
    `,
  });
};

export const sendComplaintResponseEmail = async (complaint) => {
  const companyName = process.env.COMPANY_NAME || 'GymStark Perú S.A.C.';

  return sendEmail({
    to: complaint.email,
    subject: `[${companyName}] Respuesta a su Hoja de Reclamación ${complaint.code}`,
    text:
      `Estimado(a) ${complaint.name},\n\n` +
      `Damos respuesta a su ${complaint.type} (${complaint.code}) registrado el ${formatDateLima(complaint.created_at)}:\n\n` +
      `${complaint.manager_response}\n\n` +
      `Fecha de respuesta: ${formatDateLima(complaint.responded_at)}\n` +
      `Atentamente,\n${companyName}`,
    html: `
      <div style="font-family: Arial, sans-serif; color: #1e293b; max-width: 600px;">
        <h2 style="color: #0f172a;">Respuesta a su Hoja de Reclamación</h2>
        <p>Estimado(a) <strong>${complaint.name}</strong>,</p>
        <p>Respecto a su <strong>${complaint.type}</strong> con código <strong>${complaint.code}</strong>, le informamos la respuesta oficial:</p>
        <div style="background: #f8fafc; border-left: 4px solid #2563eb; padding: 12px 16px; margin: 16px 0;">
          ${complaint.manager_response}
        </div>
        <p style="font-size: 13px; color: #475569;">
          Fecha de respuesta: ${formatDateLima(complaint.responded_at)} · ${companyName}
        </p>
      </div>
    `,
  });
};
