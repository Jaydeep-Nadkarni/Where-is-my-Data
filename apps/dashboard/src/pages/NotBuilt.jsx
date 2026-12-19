import { Construction } from 'lucide-react';
import { Page, Card } from '../components/ui.jsx';

export default function NotBuilt({ title, reason }) {
  return <Page title={title}><Card><div className="flex items-start gap-3 text-sm text-zinc-400"><Construction size={18} className="mt-0.5" />{reason}</div></Card></Page>;
}
