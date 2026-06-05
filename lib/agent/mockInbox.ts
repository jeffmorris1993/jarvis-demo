export type MockEmail = {
  id: string;
  from: string; // "Display Name <addr@x>"
  email: string;
  subject: string;
  when: string; // ISO
  body: string;
};

function iso(daysAgo: number, hour = 9) {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
}

// Canned inbox for Slice 1 — swapped for real Gmail in Slice 1b.
export const MOCK_INBOX: MockEmail[] = [
  {
    id: "m1",
    from: "Bishop Jones <bishop.jones@gracecathedral.org>",
    email: "bishop.jones@gracecathedral.org",
    subject: "Sunday's guest sermon — can you confirm?",
    when: iso(1, 8),
    body:
      "Peace be with you. We'd love to have you share a few words this Sunday during " +
      "the 11am service. Could you confirm whether you're available, and let me know if " +
      "you'd like the choir to prepare anything specific? Blessings, Bishop Jones",
  },
  {
    id: "m2",
    from: "Sarah Chen <sarah.chen@northwind.co>",
    email: "sarah.chen@northwind.co",
    subject: "Q3 budget needs your sign-off by Friday",
    when: iso(0, 14),
    body:
      "Hi — finance is blocked on the Q3 budget until we have your approval on the " +
      "marketing line items. Friday is the hard deadline before the board packet locks. " +
      "Can you review the attached and reply with a yes/no? Thanks, Sarah",
  },
  {
    id: "m3",
    from: "Stripe <receipts@stripe.com>",
    email: "receipts@stripe.com",
    subject: "Your receipt for $49.00",
    when: iso(2, 3),
    body: "Thanks for your payment. This is an automated receipt for your subscription.",
  },
  {
    id: "m4",
    from: "Marcus Reed <marcus@reed-legal.com>",
    email: "marcus@reed-legal.com",
    subject: "Contract redlines — quick turnaround?",
    when: iso(3, 16),
    body:
      "Attaching the redlined MSA. Opposing counsel wants comments back by early next " +
      "week. Nothing alarming, but there's one indemnification clause I'd like your read on. " +
      "Let me know if you want to hop on a call. — Marcus",
  },
  {
    id: "m5",
    from: "Mom <linda@familymail.com>",
    email: "linda@familymail.com",
    subject: "Dinner Sunday?",
    when: iso(1, 19),
    body: "Are you coming by for dinner Sunday? Let me know so I can plan. Love you!",
  },
  {
    id: "m6",
    from: "AWS Billing <no-reply@aws.amazon.com>",
    email: "no-reply@aws.amazon.com",
    subject: "Your AWS invoice is available",
    when: iso(5, 6),
    body: "Your monthly AWS invoice is now available in the billing console.",
  },
];
