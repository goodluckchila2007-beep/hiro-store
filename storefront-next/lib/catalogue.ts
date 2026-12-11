export type GameField = { key: string; label: string; type: 'text' | 'select'; required: boolean; options?: string[] };
export type GameCategory = {
  id: string; game: string; name: string; region: string; restriction: string; fields: GameField[];
};

// HIRO STORE is currently focused on MLBB Global and Philippines only.
export const launchCategories: GameCategory[] = [
  { id: 'mobile_legends_global', game: 'Mobile Legends', name: 'Mobile Legends Global', region: 'GLOBAL', restriction: 'GLOBAL ONLY · NOT ID / BR', fields: [{ key: 'player_id', label: 'Player ID', type: 'text', required: true }, { key: 'server_id', label: 'Zone / Server ID', type: 'text', required: true }] },
  { id: 'mobile_legends_philippines', game: 'Mobile Legends', name: 'Mobile Legends Philippines', region: 'PH', restriction: 'PHILIPPINES ACCOUNTS ONLY', fields: [{ key: 'player_id', label: 'Player ID', type: 'text', required: true }, { key: 'server_id', label: 'Zone / Server ID', type: 'text', required: true }] },
];
