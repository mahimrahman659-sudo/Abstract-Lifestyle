/**
 * Single source of truth for editable storefront text (PROJECT_CONTEXT §5).
 * Components read from here — edit copy here, not in components.
 *
 * Claims policy: every claim must be true for this store (Cash on Delivery,
 * flat-fee delivery, easy exchange). Never invent numbers, ratings or customer
 * counts. Items the owner must confirm before launch are marked "OWNER: confirm".
 */

export interface NavLink {
  label: string;
  href: string;
}

export interface FooterColumn {
  title: string;
  links: NavLink[];
}

export interface TrustItem {
  icon: 'cod' | 'orders' | 'shield' | 'support';
  title: string;
  text: string;
}

export interface SocialLink {
  label: 'Facebook' | 'Instagram' | 'X';
  href: string;
}

export const site = {
  name: 'Abstract Lifestyle',
  tagline: 'Clothing & everyday lifestyle',
  description:
    'Clothing and everyday lifestyle essentials with Cash on Delivery and flat-fee delivery.',

  /** Announcement bar — genuine shopping benefits only, no invented claims. */
  announcement: [
    'Cash on Delivery on every order',
    'Flat delivery fee on every order',
  ],

  /** Hero copy (used by the home page). */
  hero: {
    eyebrow: 'THE EVERYDAY EDIT',
    title: 'Style that feels like you.',
    subtitle:
      'Discover effortless clothing and lifestyle essentials designed for everyday living.',
    primaryCta: { label: 'Shop Collection', href: '/products' },
    secondaryCta: { label: 'Explore New Arrivals', href: '/products?sort=newest' },
  },

  /** Editorial campaign block (home page). */
  editorial: {
    eyebrow: 'CURATED FOR EVERYDAY',
    title: 'Elevate your everyday.',
    text: 'Discover versatile pieces that fit naturally into your lifestyle.',
    cta: { label: 'Explore the Collection', href: '/products' },
  },

  /** Trust strip + support block — every claim here is true for this store. */
  trust: [
    { icon: 'cod', title: 'Cash on Delivery', text: 'Pay in cash when your order arrives.' },
    { icon: 'shield', title: 'Secure Checkout', text: 'Your details stay protected.' },
    { icon: 'orders', title: 'Order History', text: 'Track order status from your account.' },
    { icon: 'support', title: 'Customer Support', text: 'We are happy to help with your orders.' },
  ] as TrustItem[],

  trustStrip: {
    title: 'Shop with confidence',
  },

  /** Support callout inside the trust section (replaces any newsletter row). */
  support: {
    title: 'Need a little help?',
    text: "We're here to help with your orders and shopping questions.",
    cta: { label: 'Contact Us', href: '/contact' },
  },

  checkout: {
    // OWNER: confirm — only keep this line if the store really calls every
    // customer to confirm Cash on Delivery orders.
    callConfirmation: 'We will call you on {phone} to confirm your order.',
    // OWNER: confirm — these are statements of fact about the store's process,
    // not marketing claims. Adjust or remove any that do not match reality.
    confirmationTitle: 'Thank you — your order is placed.',
    whatHappensNext: [
      'We call you on the phone number you gave us to confirm the order before dispatch.',
      'You pay cash to the delivery person when the order arrives.',
      'You can cancel this order while it is pending or processing, before shipment.',
    ],
    manualPaymentTitle: 'Order placed — complete your payment.',
    manualPaymentNext: [
      'Send the exact payable total to the receiving number shown on this page.',
      'Submit the sender wallet number and transaction ID so we can verify the payment.',
      'We verify the payment against our receiving account before dispatch.',
    ],
  },

  /** Home section headings and "View all" links. */
  sections: {
    categories: {
      title: 'Shop by Category',
      linkLabel: 'View all collections',
      href: '/products',
    },
    newArrivals: {
      title: 'New Arrivals',
      linkLabel: 'View all products',
      href: '/products',
    },
  },

  /** Main navigation (header bar + mobile menu). */
  nav: [
    { label: 'Home', href: '/' },
    { label: 'Shop', href: '/products' },
    { label: 'Clothing', href: '/products?category=clothing' },
    { label: 'Lifestyle', href: '/products?category=lifestyle' },
    { label: 'New Arrivals', href: '/products?sort=newest' },
  ] as NavLink[],

  footer: {
    /** Two-line brand blurb. */
    description:
      'Clothing and everyday lifestyle essentials designed for everyday living. Cash on Delivery and flat-fee delivery on every order.',
    columns: [
      {
        title: 'Shop',
        links: [
          { label: 'All Products', href: '/products' },
          { label: 'New Arrivals', href: '/products?sort=newest' },
          { label: 'Clothing', href: '/products?category=clothing' },
          { label: 'Lifestyle', href: '/products?category=lifestyle' },
        ],
      },
      {
        title: 'Collections',
        links: [
          { label: 'T-Shirts', href: '/products?category=t-shirts' },
          { label: 'Hoodies', href: '/products?category=hoodies' },
          { label: 'Accessories', href: '/products?category=accessories' },
          { label: 'Bags', href: '/products?category=bags' },
        ],
      },
      {
        title: 'Customer Service',
        links: [
          { label: 'Contact Us', href: '/contact' },
          { label: 'Shipping & Returns', href: '/shipping-returns' },
          { label: 'My Orders', href: '/orders' },
        ],
      },
      {
        title: 'Company',
        links: [
          { label: 'About', href: '/about' },
          { label: 'Privacy Policy', href: '/privacy' },
        ],
      },
    ] as FooterColumn[],
    /** Payment column copy — text only, no card logos. */
    payment: 'Cash on Delivery',
  },

  /** Product detail page — tab + trust copy. */
  productPage: {
    // OWNER: confirm — these statements must match the store's real policies before launch.
    shippingAndReturns:
      'Cash on Delivery. The delivery fee is shown at checkout.',
    trust: [
      { title: 'Cash on Delivery', text: 'Pay in cash when your order arrives.' },
      { title: 'Order history', text: 'View orders from your account.' },
      { title: 'Secure Checkout', text: 'Your details stay protected.' },
    ],
    relatedTitle: 'You may also like',
    relatedLinkLabel: 'View all',
  },

  // OWNER: confirm — replace '#' with the real profile URLs (or remove unused ones).
  socials: [] as SocialLink[],

  // Official support channel — monitored inbox confirmed by the owner.
  // Support hours are intentionally unset until the owner supplies them.
  contact: {
    email: 'mahimrahman659@gmail.com',
    hours: '',
  },
};
