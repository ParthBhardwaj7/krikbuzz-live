import type { Metadata } from 'next';
import { MatchCentre } from '@/components/match-centre';

// The server swaps these two sentences for the real teams, so every match has its own title and link preview.
const title = 'Match centre | Krikbuzz Live', description = 'Follow this match ball by ball, call the next over, and chat with fans.';
export const metadata: Metadata = { title, description, openGraph: { title, description, images: ['/share.png'], type: 'website' } };
export const generateStaticParams = () => [{ id: 'demo' }, { id: 'blitz' }];
export default function Page() {
  // Asks for the match while the scripts are still loading.
  return <><script dangerouslySetInnerHTML={{ __html: "window.kbMatch=fetch('/api/matches/'+(location.pathname.split('/')[2]||'demo').replace('.html','')).then(function(r){return r.ok?r.json():null}).catch(function(){return null})" }} /><MatchCentre /></>;
}
