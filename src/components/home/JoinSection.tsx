import { Plus } from 'lucide-react';
import { useUi } from '../../context/UiContext';
import { Newsletter } from '../Newsletter';
import { Button } from '../ui/Button';
import { Container } from '../ui/Container';

/** One call to action for owners, one quiet sign-up. Dark, to bookend the hero. */
export function JoinSection() {
  const ui = useUi();
  return (
    <section aria-labelledby="join-title" className="pb-20 sm:pb-28">
      <Container>
        <div className="surface-dark relative isolate overflow-hidden rounded-[2rem] bg-ink-950 px-6 py-12 text-ivory sm:rounded-[2.5rem] sm:px-12 sm:py-16 lg:px-16">
          <div aria-hidden="true" className="absolute inset-0 -z-10">
            <div className="absolute inset-0 bg-[radial-gradient(70%_90%_at_100%_0%,#1d2962_0%,#0a1022_65%)]" />
            <div className="stage-pattern absolute inset-0 opacity-[0.05] [-webkit-mask-image:linear-gradient(115deg,#000,transparent_60%)] [mask-image:linear-gradient(115deg,#000,transparent_60%)]" />
          </div>
          <div className="grid grid-cols-1 gap-12 lg:grid-cols-2 lg:items-end lg:gap-16">
            <div>
              <h2 id="join-title" className="type-title text-[clamp(2rem,4.4vw,3.4rem)] text-ivory">
                Own a business? Put it on the map.
              </h2>
              <p className="mt-4 max-w-md text-base leading-relaxed text-ivory/70 sm:text-[17px]">
                Add your business so people across Nigeria can find, call and message you. Our team reviews each listing before it goes live.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Button variant="brass" size="lg" leading={<Plus className="h-4 w-4" aria-hidden="true" />} onClick={ui.openAddBusiness}>
                  List your business
                </Button>
                <Button variant="glass" size="lg" onClick={ui.openPostAd}>
                  Post an ad
                </Button>
              </div>
            </div>
            <Newsletter />
          </div>
        </div>
      </Container>
    </section>
  );
}
