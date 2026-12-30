import type { Metadata } from 'next';
import { PageIntro } from '@/components/marketing/parts';
import { ContactAddress } from '@/components/marketing/plans';

export const metadata: Metadata = { title: 'Contact', description: 'How to reach KASUWA AI.' };

export default function ContactPage() {
  return (
    <>
      <PageIntro title="Talk to us">
        <p>
          Do you sell through chat messages in Lagos? We would like to hear how you work, even if
          you never use KASUWA AI. Write to us about anything else, too.
        </p>
      </PageIntro>
      <div className="mx-auto max-w-6xl space-y-6 px-6 pt-10">
        <ContactAddress />
        <p className="text-muted max-w-xl">
          If you ordered something from a shop, please write to the shop. We cannot see or change
          its orders.
        </p>
      </div>
    </>
  );
}
