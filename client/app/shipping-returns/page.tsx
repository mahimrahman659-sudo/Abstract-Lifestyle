import type { Metadata } from "next";
import { fetchShippingConfig } from "@/lib/api/server";
import { site } from "@/config/site";
import { formatPoisha } from "@/lib/utils/money";

export const metadata: Metadata = {
  title: "Shipping & Returns",
  description: "Shipping and returns policy for Abstract Lifestyle orders.",
};

/**
 * Published commercial policy — owner-approved statements only (2026-12-02).
 * Delivery charges and estimate windows are rendered from the live backend
 * configuration (GET /api/shipping-config) and appear only while zone pricing
 * is actually active (configured AND mapping-approved) — the page never
 * advertises rates checkout cannot charge. Coverage, returns and support
 * sections are configuration-independent.
 */
export default async function ShippingReturnsPage() {
  const shipping = await fetchShippingConfig();

  return (
    <div className="mx-auto max-w-3xl px-4 py-12">
      <h1 className="text-3xl font-semibold tracking-tight text-ink">Shipping &amp; Returns</h1>
      <div className="mt-8 space-y-6 text-sm leading-relaxed text-muted">
        <section aria-labelledby="delivery-coverage-heading">
          <h2 id="delivery-coverage-heading" className="text-base font-semibold text-ink">
            Delivery coverage
          </h2>
          <p className="mt-2">We deliver across Bangladesh.</p>
          <p className="mt-2">
            Delivery is subject to address verification and actual service availability for your
            area.
          </p>
        </section>

        <section aria-labelledby="delivery-charges-heading">
          <h2 id="delivery-charges-heading" className="text-base font-semibold text-ink">
            Delivery charges
          </h2>
          {shipping.pricingActive && shipping.insideFee !== null && shipping.outsideFee !== null ? (
            <>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                <li>Inside Dhaka: {formatPoisha(shipping.insideFee)}</li>
                <li>Outside Dhaka: {formatPoisha(shipping.outsideFee)}</li>
              </ul>
              <p className="mt-2">
                Your exact delivery charge is calculated by our system from your delivery address
                and shown before you place the order.
              </p>
            </>
          ) : (
            <p className="mt-2">
              The delivery charge is calculated for your delivery address and shown at checkout
              before you place the order.
            </p>
          )}
        </section>

        {shipping.pricingActive && shipping.etaDays ? (
          <section aria-labelledby="delivery-times-heading">
            <h2 id="delivery-times-heading" className="text-base font-semibold text-ink">
              Estimated delivery times
            </h2>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              <li>
                Inside Dhaka: {shipping.etaDays.inside_dhaka.min}–
                {shipping.etaDays.inside_dhaka.max} days (estimate)
              </li>
              <li>
                Outside Dhaka: {shipping.etaDays.outside_dhaka.min}–
                {shipping.etaDays.outside_dhaka.max} days (estimate)
              </li>
            </ul>
            <p className="mt-2">
              These are estimates, not guaranteed delivery dates. Orders use Cash on Delivery and
              are confirmed with you by phone or WhatsApp before dispatch.
            </p>
          </section>
        ) : null}

        <section aria-labelledby="returns-heading">
          <h2 id="returns-heading" className="text-base font-semibold text-ink">
            Returns and exchanges
          </h2>
          <p className="mt-2">
            Eligible products may be returned or exchanged for a different size within7 days of
            delivery. To request a return or exchange, please contact our customer support team
            with your order details at{" "}
            <a href={`mailto:${site.contact.email}`} className="text-brand hover:underline">
              {site.contact.email}
            </a>
            .
          </p>
          <p className="mt-2">
            This policy does not affect any rights you have under applicable consumer law.
          </p>
        </section>

        <section aria-labelledby="support-hours-heading">
          <h2 id="support-hours-heading" className="text-base font-semibold text-ink">
            Customer support
          </h2>
          <p className="mt-2">
            Email:{" "}
            <a href={`mailto:${site.contact.email}`} className="text-brand hover:underline">
              {site.contact.email}
            </a>
          </p>
          <p className="mt-1">Hours: {site.contact.hours}</p>
        </section>
      </div>
    </div>
  );
}
