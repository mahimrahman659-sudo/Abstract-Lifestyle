import type { Metadata } from "next";
import { site } from "@/config/site";

export const metadata: Metadata = {
  title: "Privacy",
  description: "Privacy policy for Abstract Lifestyle.",
};

export default function PrivacyPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-12">
      <h1 className="text-3xl font-semibold tracking-tight text-ink">Privacy policy</h1>
      <div className="mt-8 space-y-4 text-sm leading-relaxed text-muted">
        <p>
          We collect only what is needed to fulfil orders: your account details, shipping address
          and order history.
        </p>
        <p>
          Account details and saved addresses can be managed from your account page.
        </p>

        <h2 className="pt-4 text-base font-semibold text-ink">Store activity</h2>
        <p>
          To understand how the store is used and to improve it, we can record store activity such
          as pages and products viewed, searches, filters, cart actions and checkouts. This is
          first-party only: we do not use advertising networks, do not sell activity data and do
          not share it with third parties for marketing.
        </p>
        <p>
          Activity records are linked to your account when you are signed in, and to a random
          browser identifier when you are not. We never store raw IP addresses, browser
          user-agent strings, passwords, one-time codes or payment transaction references in
          activity records. Your order and payment history stay in your order records, which remain
          the source of truth for purchases and refunds.
        </p>
        <p>
          Behavioral activity records are scheduled for automatic expiration after 90 days.
          Browsing analytics are collected only with your consent; essential records related to
          orders, payments and account security are kept as part of operating the service and are
          not affected by that schedule.
        </p>
        <p>
          Store activity is optional and is described here regardless of whether it is currently
          running on this store. This default-deny applies to optional analytics only: no
          behavioral activity is recorded before you make a choice, and none is recorded after you
          decline — it is collected only when optional analytics are available on this store and
          you have accepted them. The essential records we keep to run the store, including orders,
          payments and account security, are not covered by this switch. Declining, or not yet
          choosing, never affects shopping, accounts or checkout.
        </p>
        <p>
          You can accept or reject optional analytics at any time from{' '}
          <a href="/privacy/preferences" className="text-brand hover:underline">
            Privacy preferences
          </a>
          . Declining never affects shopping, accounts or checkout.
        </p>
        <p>
          You can ask us to delete your stored activity at any time using our{' '}
          <a href="/contact" className="text-brand hover:underline">
            contact page
          </a>
          , or by emailing{' '}
          <a
            href={`mailto:${site.contact.email}`}
            className="text-brand hover:underline"
          >
            {site.contact.email}
          </a>
          , and we will remove it.
        </p>
      </div>
    </div>
  );
}
