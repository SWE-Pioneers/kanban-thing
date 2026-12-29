import { baseUrl } from '@/lib/metadata'
import { useDocumentTitle } from '@/hooks/use-document-title'
import { FAQS } from './faqs'
import HomeContent from './home-content'

const title = 'WingKanban — WingCo Shared Kanban Board'

const organizationId = `${baseUrl}/#organization`

const structuredData = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      '@id': organizationId,
      name: 'WingKanban',
      url: baseUrl,
      description:
        'WingKanban makes a free online kanban board you share by link, with accounts, permanent boards, full history, and nothing to install.',
      founder: {
        '@type': 'Person',
        name: 'Tron Schell',
        sameAs: 'https://www.linkedin.com/in/tron-schell-aa0856181/',
      },
      sameAs: [
        'https://bsky.app/profile/kanbanthing.bsky.social',
        'https://twitter.com/kanbanthing',
      ],
    },
    {
      '@type': 'WebSite',
      '@id': `${baseUrl}/#website`,
      name: 'WingKanban',
      url: baseUrl,
      inLanguage: 'en',
      publisher: { '@id': organizationId },
    },
    {
      '@type': ['SoftwareApplication', 'WebApplication'],
      '@id': `${baseUrl}/#app`,
      name: 'WingKanban',
      url: baseUrl,
      applicationCategory: 'BusinessApplication',
      operatingSystem: 'Any',
      publisher: { '@id': organizationId },
      offers: {
        '@type': 'Offer',
        price: '0',
        priceCurrency: 'USD',
      },
      description:
        'A free online kanban board you share by link or keep permanently in your account. Name a board, set a password, send the link, and everyone drags the same cards.',
      featureList: [
        'Optional accounts or instant no-sign-up boards',
        'Always free',
        'Permanent boards or timed lifespan',
        'Full board activity history',
        'Shareable board links',
        'Read-only share links',
        'Drag and drop interface',
        'Six interface themes',
      ],
    },
    {
      '@type': 'FAQPage',
      '@id': `${baseUrl}/#faq`,
      mainEntity: FAQS.map(({ question, answer }) => ({
        '@type': 'Question',
        name: question,
        acceptedAnswer: { '@type': 'Answer', text: answer },
      })),
    },
  ],
}

export default function Home() {
  useDocumentTitle(
    title,
    'Create a shared kanban board online — permanent boards, full history, optional accounts, or instant share links. Free, and it stays free.'
  )

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
      />
      <HomeContent />
    </>
  )
}
