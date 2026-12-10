import { Mail, MapPin, Phone } from 'lucide-react';
import React from 'react';
import { useData } from '../context/DataContext';
import { useUi } from '../context/UiContext';
import { SITE_NAME } from '../lib/config';
import { paths } from '../lib/router';
import { safeHttpUrl } from '../lib/security';
import { Logo } from './brand/Logo';
import { Container } from './ui/Container';
import { Link } from './ui/Link';

const linkClass = 'rounded text-left text-ivory/70 transition-colors hover:text-ivory';

export const Footer: React.FC = () => {
  const { settings } = useData();
  const ui = useUi();
  const whatsappDigits = settings.whatsapp.replace(/[^0-9]/g, '');
  const whatsappUrl = whatsappDigits ? safeHttpUrl(`https://wa.me/${whatsappDigits}`) : undefined;

  return (
    <footer className="surface-dark relative isolate overflow-hidden bg-ink-950 pb-8 pt-16 text-sm text-ivory/70">
      <div aria-hidden="true" className="stage-pattern absolute inset-0 -z-10 opacity-[0.035] [-webkit-mask-image:linear-gradient(to_bottom,#000,transparent_70%)] [mask-image:linear-gradient(to_bottom,#000,transparent_70%)]" />
      <Container>
        <div className="grid grid-cols-1 gap-12 md:grid-cols-[1.4fr_1fr_1fr_1fr]">
          <div>
            <Link to={paths.home} aria-label={`${SITE_NAME}, home`} className="inline-block rounded-lg text-ivory">
              <Logo />
            </Link>
            <p className="mt-4 max-w-xs leading-relaxed">Nigeria’s business directory and marketplace, across all 36 states and the Federal Capital Territory.</p>
            {(settings.contactEmail || settings.contactPhone || whatsappUrl || settings.address) && (
              <ul className="mt-5 space-y-2">
                {settings.contactEmail && (
                  <li className="flex items-center gap-2.5">
                    <Mail className="h-4 w-4 shrink-0 text-brass-300" aria-hidden="true" />
                    <a className={linkClass} href={`mailto:${settings.contactEmail}`}>
                      {settings.contactEmail}
                    </a>
                  </li>
                )}
                {settings.contactPhone && (
                  <li className="flex items-center gap-2.5">
                    <Phone className="h-4 w-4 shrink-0 text-brass-300" aria-hidden="true" />
                    <a className={linkClass} href={`tel:${settings.contactPhone.replace(/\s+/g, '')}`}>
                      {settings.contactPhone}
                    </a>
                  </li>
                )}
                {settings.address && (
                  <li className="flex items-start gap-2.5">
                    <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-brass-300" aria-hidden="true" />
                    <span>{settings.address}</span>
                  </li>
                )}
              </ul>
            )}
          </div>

          <nav aria-label="Explore">
            <h2 className="mb-4 font-semibold text-ivory">Explore</h2>
            <ul className="space-y-2.5">
              <li><Link className={linkClass} to={paths.explore}>All businesses</Link></li>
              <li><Link className={linkClass} to="/#categories">Categories</Link></li>
              <li><Link className={linkClass} to={paths.states}>Locations</Link></li>
              <li><Link className={linkClass} to={paths.marketplace}>Marketplace</Link></li>
            </ul>
          </nav>

          <nav aria-label="For businesses">
            <h2 className="mb-4 font-semibold text-ivory">For businesses</h2>
            <ul className="space-y-2.5">
              <li><button type="button" className={linkClass} onClick={ui.openAddBusiness}>List your business</button></li>
              <li><button type="button" className={linkClass} onClick={ui.openPostAd}>Post an ad</button></li>
            </ul>
          </nav>

          <nav aria-label="Company">
            <h2 className="mb-4 font-semibold text-ivory">Company</h2>
            <ul className="space-y-2.5">
              <li><Link className={linkClass} to={paths.about}>About</Link></li>
              <li><Link className={linkClass} to={paths.contact}>Contact</Link></li>
              <li><button type="button" className={linkClass} onClick={ui.openEmergency}>Emergency numbers</button></li>
            </ul>
          </nav>
        </div>

        <div className="mt-14 flex flex-col gap-3 border-t border-white/10 pt-6 text-[13px] text-ivory/55 md:flex-row md:items-center md:justify-between">
          <p>
            © {new Date().getFullYear()} {SITE_NAME}. Listings are provided by businesses and members.{' '}
            <Link to={paths.contact} className="underline underline-offset-2 hover:text-ivory">
              Spotted a problem? Tell us.
            </Link>
          </p>
          <p>
            Map data:{' '}
            <a href="https://www.naturalearthdata.com/" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-ivory">
              Natural Earth
            </a>
          </p>
        </div>
      </Container>
    </footer>
  );
};
