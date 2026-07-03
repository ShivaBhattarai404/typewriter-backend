import nodemailer from 'nodemailer'
import { config } from '../config.js'

function hasSmtpConfig() {
  return Boolean(config.smtpHost && config.smtpUser && config.smtpPass)
}

export function createMailer() {
  if (!hasSmtpConfig()) {
    return {
      async sendMail(message) {
        console.log('[mail:stub]', message)
        return { accepted: [message.to], messageId: 'stub' }
      },
    }
  }

  return nodemailer.createTransport({
    host: config.smtpHost,
    port: config.smtpPort,
    secure: config.smtpPort === 465,
    auth: {
      user: config.smtpUser,
      pass: config.smtpPass,
    },
  })
}

export const mailer = createMailer()
