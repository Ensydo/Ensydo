import nodemailer from 'nodemailer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { smtpSender } from '../src/mail';

describe('smtpSender', () => {
  afterEach(() => vi.restoreAllMocks());

  /** What nodemailer is asked to send, without an SMTP server. */
  function sent(config: Parameters<typeof smtpSender>[0]) {
    const sendMail = vi.fn().mockResolvedValue({});
    vi.spyOn(nodemailer, 'createTransport').mockReturnValue({ sendMail } as never);
    return { send: smtpSender(config), sendMail };
  }

  it('sets Reply-To when the instance has one', async () => {
    const { send, sendMail } = sent({
      transport: 'smtp://h',
      from: '"Ensydo" <notify@mail.example.com>',
      replyTo: 'support@example.com',
    });
    await send('a@example.com', 'Hi', 'text');
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: '"Ensydo" <notify@mail.example.com>',
        replyTo: 'support@example.com',
        to: 'a@example.com',
      }),
    );
  });

  it('sends no Reply-To without one', async () => {
    const { send, sendMail } = sent({ transport: 'smtp://h', from: '"Ensydo" <a@b>' });
    await send('a@example.com', 'Hi', 'text');
    expect(sendMail.mock.calls[0]![0]).not.toHaveProperty('replyTo');
  });
});
