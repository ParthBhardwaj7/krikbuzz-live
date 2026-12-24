import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import localFont from 'next/font/local';
import './globals.css';

// Preloaded, with a fallback of the same size, so the page does not jump when they arrive.
const sign = localFont({ src: '../../../node_modules/@fontsource-variable/big-shoulders/files/big-shoulders-latin-wght-normal.woff2', weight: '100 900', variable: '--face-sign' });
const sans = localFont({ src: '../../../node_modules/@fontsource-variable/hanken-grotesk/files/hanken-grotesk-latin-wght-normal.woff2', weight: '100 900', variable: '--face-sans' });
const about = 'Live cricket, ball by ball: call the next over, chat with fans, and ask the match anything.';
export const metadata: Metadata = {
  metadataBase: new URL(process.env.SITE_URL || 'http://localhost:3000'),
  openGraph: { title: 'Krikbuzz Live', description: about, images: [{ url: '/share.png', width: 1200, height: 630, alt: 'The Krikbuzz Live scoreboard and ground' }], type: 'website' }, twitter: { card: 'summary_large_image' },
  title: 'Krikbuzz Live', description: about,
  manifest: '/manifest.webmanifest', icons: { icon: '/icon.svg', apple: '/icon-192.png' }, appleWebApp: { capable: true, title: 'Krikbuzz', statusBarStyle: 'black-translucent' },
};
export const viewport: Viewport = { themeColor: '#0f2a26', width: 'device-width', initialScale: 1, viewportFit: 'cover' };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${sign.variable} ${sans.variable}`} suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: "try{if(localStorage.getItem('kb:theme')==='day')document.documentElement.dataset.theme='day'}catch(e){}" }} /></head>
      <body>{children}</body>
    </html>
  );
}
