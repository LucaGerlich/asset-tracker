"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { Eyebrow } from "@/components/marketing/primitives/Eyebrow";

const tiers = [
  {
    name: "Starter",
    price: "$0",
    period: "/mo",
    description: "Perfect for small teams getting started with asset tracking.",
    features: ["Up to 100 assets", "3 users", "Basic reports"],
    cta: "Get Started Free",
    ctaHref: "/register",
    highlighted: false,
  },
  {
    name: "Professional",
    price: "$29",
    period: "/mo",
    description:
      "For growing teams that need advanced features and automation.",
    features: [
      "Up to 5,000 assets",
      "25 users",
      "Advanced reports",
      "Custom fields",
      "Workflow automation",
      "API access",
      "Procurement",
      "Cost dashboard",
    ],
    cta: "Start Free Trial",
    ctaHref: "/register",
    highlighted: true,
  },
  {
    name: "Enterprise",
    price: "$99",
    period: "/mo",
    description: "For organizations that outgrow the Professional limits.",
    features: [
      "Unlimited assets",
      "Unlimited users",
      "Everything in Professional",
    ],
    cta: "Get Started",
    ctaHref: "/register",
    highlighted: false,
  },
];

const faqs = [
  {
    question: "Is there a free trial for paid plans?",
    answer:
      "Yes. New organizations start with a 14-day trial of Professional, no credit card required. You have access to all Professional features during the trial.",
  },
];

function FAQItem({ question, answer }: { question: string; answer: string }) {
  const [open, setOpen] = useState(false);

  return (
    <div className="border-mkt-line border-b">
      <button
        type="button"
        className="flex w-full items-center justify-between gap-4 py-5 text-left"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
      >
        <span className="text-sm font-medium">{question}</span>
        <ChevronDown
          aria-hidden="true"
          className={`text-mkt-muted h-4 w-4 shrink-0 transition-transform duration-200 ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>
      {open && (
        <p className="text-mkt-muted pb-5 text-sm leading-relaxed">{answer}</p>
      )}
    </div>
  );
}

export default function PricingPageClient() {
  return (
    <>
      <section className="border-mkt-line relative overflow-hidden border-b">
        <div
          aria-hidden="true"
          className="mkt-grid pointer-events-none absolute inset-0"
        />
        <div className="relative mx-auto max-w-2xl px-4 pt-20 pb-16 text-center sm:px-6 sm:pt-28">
          <Eyebrow>PRICING</Eyebrow>
          <h1 className="mt-5 text-4xl font-semibold tracking-tight sm:text-5xl">
            Simple, transparent pricing
          </h1>
          <p className="text-mkt-muted mt-4 text-lg">
            Start free and scale as your team grows. No hidden fees, no
            surprises.
          </p>
        </div>
      </section>

      <section className="py-16 sm:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="border-mkt-line bg-mkt-line grid gap-px overflow-hidden rounded-xl border lg:grid-cols-3">
            {tiers.map((tier) => (
              <article
                key={tier.name}
                data-tier={tier.name}
                className={`bg-mkt-surface relative flex min-w-0 flex-col p-8 ${
                  tier.highlighted ? "ring-mkt-accent ring-1 ring-inset" : ""
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <h2 className="text-lg font-semibold">{tier.name}</h2>
                  {tier.highlighted && (
                    <span className="font-mkt-mono text-mkt-accent text-[11px] tracking-widest uppercase">
                      Recommended
                    </span>
                  )}
                </div>
                <p className="text-mkt-muted mt-2 text-sm">
                  {tier.description}
                </p>
                <p className="font-mkt-mono mt-6">
                  <span className="text-4xl">{tier.price}</span>
                  <span className="text-mkt-muted text-sm">{tier.period}</span>
                </p>

                <ul className="mt-6 flex-1 space-y-3">
                  {tier.features.map((feature) => (
                    <li
                      key={feature}
                      className="text-mkt-muted flex items-start gap-2 text-sm"
                    >
                      <span
                        aria-hidden="true"
                        className="font-mkt-mono text-mkt-accent"
                      >
                        →
                      </span>
                      <span>{feature}</span>
                    </li>
                  ))}
                </ul>

                <Link
                  href={tier.ctaHref}
                  className={`mt-8 block rounded-md px-4 py-2.5 text-center text-sm font-medium ${
                    tier.highlighted
                      ? "bg-mkt-accent-fill text-mkt-accent-fill-fg"
                      : "border-mkt-line hover:border-mkt-text border"
                  }`}
                >
                  {tier.cta}
                </Link>
                <p className="font-mkt-mono text-mkt-muted mt-4 text-[11px]">
                  limits · {tier.features[0].toLowerCase()} ·{" "}
                  {tier.features[1].toLowerCase()}
                </p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="border-mkt-line border-t py-20 sm:py-28">
        <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8">
          <Eyebrow>FAQ</Eyebrow>
          <h2 className="mt-4 mb-10 text-2xl font-semibold tracking-tight sm:text-3xl">
            Frequently asked questions
          </h2>
          <div className="border-mkt-line border-t">
            {faqs.map((faq) => (
              <FAQItem
                key={faq.question}
                question={faq.question}
                answer={faq.answer}
              />
            ))}
          </div>
        </div>
      </section>
    </>
  );
}
