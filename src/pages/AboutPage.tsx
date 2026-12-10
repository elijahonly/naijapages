import { ClipboardCheck, Flag, Mail, MessageCircle, Search, ShieldCheck, ShoppingBag, Store, UserCheck } from 'lucide-react';
import React from 'react';
import { Button, ButtonLink } from '../components/ui/Button';
import { Container } from '../components/ui/Container';
import { PageBand } from '../components/ui/PageBand';
import { useData } from '../context/DataContext';
import { useUi } from '../context/UiContext';
import { CATEGORIES, STATES_DATA } from '../data/nigeriaData';
import { paths } from '../lib/router';
import { breadcrumbJsonLd, useSeo } from '../lib/seo';

const DEFAULT_STORY = [
  'NaijaPages brings Nigeria’s businesses and everyday buyers and sellers together in one place. Whether you’re looking for a trusted mechanic in Enugu, a caterer in Abuja, or a second-hand phone in Lagos, our goal is simple: make it quick to find the right people and easy to contact them directly.',
  'We cover all 36 States and the Federal Capital Territory, and we built the platform around how Nigerians actually do business: a phone call, a WhatsApp message, and clear directions to the shop.',
];

const DO_ITEMS = [
  { icon: Search, title: 'Find a business you can trust', body: 'Search by state, local government area or category. See opening hours and reviews, then call, WhatsApp or get directions in one tap.' },
  { icon: ShoppingBag, title: 'Buy and sell on the Marketplace', body: 'Browse ads for phones, vehicles, property, fashion and more, or post your own. Buyers and sellers talk directly, with no middleman.' },
  { icon: Store, title: 'Get your business found', body: 'List your business so customers in your area can discover you, and claim your listing to earn the verified badge once we’ve checked your details.' },
];

const TRUST_ITEMS = [
  { icon: ClipboardCheck, title: 'Reviewed before they go live', body: 'New business listings are checked by our team before they appear in the directory.' },
  { icon: ShieldCheck, title: 'Verified means checked', body: 'The Verified badge is awarded by our team after reviewing a business’s details. It can’t be self-declared.' },
  { icon: UserCheck, title: 'Registered members only', body: 'You need an account with a verified email to list a business, post an ad or write a review, which keeps out anonymous spam.' },
  { icon: Flag, title: 'Report and removal', body: 'Every listing and ad has a Report button. We review reports, remove content that breaks the rules and suspend repeat offenders.' },
];

const STEPS = [
  { n: 1, title: 'Create a free account', body: 'Sign up with Google or email, and verify your address.' },
  { n: 2, title: 'Submit your details', body: 'Add your business information, location and contact numbers.' },
  { n: 3, title: 'We review it', body: 'Our team checks the listing. Track its status under My Submissions.' },
  { n: 4, title: 'Go live and get found', body: 'Once approved, customers can find you, call you and review you.' },
];

export const AboutPage: React.FC = () => {
  const { settings, businesses, marketplaceItems } = useData();
  const ui = useUi();

  useSeo({
    title: 'About NaijaPages | Nigeria’s business directory and marketplace',
    description: 'NaijaPages is a business directory and marketplace for all 36 states and the FCT of Nigeria, built so that finding a trusted business takes a phone call or a WhatsApp message.',
    path: paths.about,
    jsonLd: [breadcrumbJsonLd([{ name: 'Home', path: '/' }, { name: 'About', path: paths.about }])],
  });

  const story = settings.aboutStory.trim() ? settings.aboutStory.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean) : DEFAULT_STORY;
  const stats = [
    { value: businesses.length.toLocaleString(), label: 'Business listings' },
    { value: String(STATES_DATA.length), label: 'States and the FCT' },
    { value: marketplaceItems.length.toLocaleString(), label: 'Marketplace ads' },
    { value: String(CATEGORIES.filter((c) => c.key !== 'All').length), label: 'Business categories' },
  ];

  return (
    <>
      <PageBand>
        <div className="max-w-3xl">
          <h1 className="type-display text-[clamp(2.6rem,6vw,5rem)]">Nigeria’s businesses, one call away.</h1>
          <p className="mt-5 max-w-xl text-base leading-relaxed text-ivory/70 sm:text-[17px]">
            A business directory and marketplace built so that finding a trusted business, or selling something, takes a phone call or a WhatsApp message.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <ButtonLink to={paths.explore} variant="glass" size="lg">
              Browse the directory
            </ButtonLink>
            <Button variant="brass" size="lg" onClick={ui.openAddBusiness}>
              List your business
            </Button>
          </div>
        </div>
      </PageBand>

      <Container as="section" aria-label="NaijaPages in numbers" className="py-14 sm:py-20">
        <dl className="grid grid-cols-2 gap-x-8 gap-y-10 md:grid-cols-4">
          {stats.map((s) => (
            <div key={s.label} className="border-t border-ink-300 pt-4 dark:border-ink-700">
              <dd className="type-title text-[clamp(2.4rem,5vw,3.6rem)] tabular-nums text-ink-950 dark:text-white">{s.value}</dd>
              <dt className="mt-1 text-sm text-ink-600 dark:text-ink-300">{s.label}</dt>
            </div>
          ))}
        </dl>
      </Container>

      <Container as="section" className="grid grid-cols-1 gap-8 pb-16 sm:pb-24 lg:grid-cols-[1fr_1.4fr] lg:gap-20">
        <h2 className="type-title text-[clamp(2rem,4vw,3rem)] text-ink-950 dark:text-white">What NaijaPages is about</h2>
        <div className="space-y-5 text-base leading-relaxed text-ink-700 sm:text-[17px] dark:text-ink-200">
          {story.map((p, i) => (
            <p key={i} className="whitespace-pre-line">
              {p}
            </p>
          ))}
        </div>
      </Container>

      <section className="bg-ink-100/60 py-16 sm:py-24 dark:bg-ink-900/40">
        <Container>
          <h2 className="type-title max-w-xl text-[clamp(2rem,4vw,3rem)] text-ink-950 dark:text-white">What you can do here</h2>
          <ul className="mt-12 grid grid-cols-1 gap-10 md:grid-cols-3 md:gap-8">
            {DO_ITEMS.map(({ icon: Icon, title, body }) => (
              <li key={title} className="border-t border-ink-300 pt-6 dark:border-ink-700">
                <span className="grid h-11 w-11 place-items-center rounded-2xl bg-ink-900 text-white dark:bg-ivory dark:text-ink-950">
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </span>
                <h3 className="type-subtitle mt-5 text-[1.5rem] text-ink-950 dark:text-white">{title}</h3>
                <p className="mt-2 text-[15px] leading-relaxed text-ink-600 dark:text-ink-300">{body}</p>
              </li>
            ))}
          </ul>
        </Container>
      </section>

      <Container as="section" className="py-16 sm:py-24">
        <div className="max-w-xl">
          <h2 className="type-title text-[clamp(2rem,4vw,3rem)] text-ink-950 dark:text-white">How we keep the platform trustworthy</h2>
          <p className="mt-3 text-base text-ink-600 dark:text-ink-300">A directory is only useful if you can rely on it. These are the checks built into NaijaPages.</p>
        </div>
        <ul className="mt-12 grid grid-cols-1 gap-x-12 gap-y-8 sm:grid-cols-2">
          {TRUST_ITEMS.map(({ icon: Icon, title, body }) => (
            <li key={title} className="flex gap-4">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-brass-100 text-brass-800 dark:bg-brass-950/60 dark:text-brass-300">
                <Icon className="h-5 w-5" aria-hidden="true" />
              </span>
              <div>
                <h3 className="font-semibold text-ink-950 dark:text-white">{title}</h3>
                <p className="mt-1 text-[15px] leading-relaxed text-ink-600 dark:text-ink-300">{body}</p>
              </div>
            </li>
          ))}
        </ul>
      </Container>

      <Container as="section" className="pb-16 sm:pb-24">
        <div className="surface-dark relative isolate overflow-hidden rounded-[2rem] bg-ink-950 px-6 py-12 text-ivory sm:rounded-[2.5rem] sm:px-12 sm:py-16">
          <div aria-hidden="true" className="absolute inset-0 -z-10 bg-[radial-gradient(70%_90%_at_100%_0%,#1d2962_0%,#0a1022_65%)]" />
          <p className="text-sm font-medium text-brass-300">For business owners</p>
          <h2 className="type-title mt-2 max-w-xl text-[clamp(2rem,4vw,3rem)]">List your business in four steps</h2>
          <ol className="mt-10 grid grid-cols-1 gap-8 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((s) => (
              <li key={s.n} className="border-t border-white/15 pt-5">
                <span className="type-title text-4xl tabular-nums text-brass-300">{s.n}</span>
                <h3 className="mt-3 font-semibold">{s.title}</h3>
                <p className="mt-1 text-[15px] leading-relaxed text-ivory/70">{s.body}</p>
              </li>
            ))}
          </ol>
          <Button variant="brass" size="lg" className="mt-10" onClick={ui.openAddBusiness}>
            Start your listing
          </Button>
        </div>
      </Container>

      <Container as="section" className="pb-20 text-center sm:pb-28">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-jade-50 text-jade-700 dark:bg-jade-950 dark:text-jade-300">
          <MessageCircle className="h-6 w-6" aria-hidden="true" />
        </span>
        <h2 className="type-title mt-5 text-[clamp(1.8rem,3.4vw,2.5rem)] text-ink-950 dark:text-white">Questions, feedback or a problem to report?</h2>
        <p className="mt-2 text-ink-600 dark:text-ink-300">We’d love to hear from you.</p>
        <ButtonLink to={paths.contact} variant="primary" size="lg" className="mt-6" leading={<Mail className="h-4 w-4" aria-hidden="true" />}>
          Contact us
        </ButtonLink>
      </Container>
    </>
  );
};
