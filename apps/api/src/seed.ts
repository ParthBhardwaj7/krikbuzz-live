import type { Role } from '@krikbuzz/cricket';
import type { PoolClient } from 'pg';
import type { Db } from './infra';

// Every side and player here is fictional, so no real person's statistics are ever implied.
const ROLES: Role[] = ['BAT', 'BAT', 'BAT', 'WK', 'BAT', 'AR', 'AR', 'BWL', 'BWL', 'BWL', 'BWL'];
export const SQUADS = {
  RIS: { name: 'Rann Risers', players: ['Arjun Mehra', 'Dev Rana', 'Nakul Bhosle', 'Ishir Vaidya', 'Tejas Solanki', 'Kabir Sandhu', 'Omkar Jadeli', 'Farhan Mirza', 'Lakshit Gohel', 'Bhuvan Rathi', 'Zubin Darukar'] },
  COM: { name: 'Konkan Comets', players: ['Reyansh Kulkar', 'Sahil Gawde', 'Vihaan Prabhu', 'Aarav Naikar', 'Rohan Salgao', 'Milind Tarkar', 'Jovan Pinto', 'Imran Kazi', 'Siddhant Morajkar', 'Pranit Dalvi', 'Yash Khandep'] },
  MAV: { name: 'Malwa Mavericks', players: ['Uday Chouhan', 'Kartik Baghel', 'Neel Tomar', 'Manav Purohit', 'Girish Solan', 'Rudra Parmar', 'Hemant Yadu', 'Asif Qureshi', 'Dhruv Malvi', 'Naman Joshi', 'Tarun Sisod'] },
  CHA: { name: 'Chilika Chargers', players: ['Subrat Panda', 'Ansh Mohanty', 'Jayant Sahu', 'Bikram Dasmohan', 'Soham Rout', 'Pranav Behera', 'Ritvik Nayak', 'Debashis Jena', 'Ashok Swain', 'Kunal Barik', 'Mihir Pradhan'] },
};

export async function createMatch(c: PoolClient, m: { id: string; title: string; a: keyof typeof SQUADS; b: keyof typeof SQUADS; overs: number; loops?: boolean }) {
  const team = (code: keyof typeof SQUADS) => JSON.stringify({ code, name: SQUADS[code].name });
  const made = await c.query(
    'INSERT INTO matches (id, title, team_a, team_b, overs_limit, loops) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING id',
    [m.id, m.title, team(m.a), team(m.b), m.overs, !!m.loops]);
  if (!made.rowCount) return false;
  for (const code of [m.a, m.b])
    for (const [i, name] of SQUADS[code].players.entries())
      await c.query('INSERT INTO players VALUES ($1,$2,$3,$4,$5,$6)', [m.id, `${code.toLowerCase()}-${i + 1}`, code, name, i, ROLES[i]]);
  return true;
}

export const seedMatches = (db: Db) => db.tx(async (c) => {
  await createMatch(c, { id: 'demo', title: 'Floodlight T20', a: 'RIS', b: 'COM', overs: 20, loops: true });
  await createMatch(c, { id: 'coastal', title: 'Coastal Cup', a: 'CHA', b: 'COM', overs: 10, loops: true });
  await createMatch(c, { id: 'plateau', title: 'Plateau Trophy', a: 'MAV', b: 'RIS', overs: 20, loops: true });
  await createMatch(c, { id: 'blitz', title: 'Five-Over Blitz', a: 'MAV', b: 'CHA', overs: 5 });
});
