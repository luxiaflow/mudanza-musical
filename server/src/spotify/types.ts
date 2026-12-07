/** Modelo normalizado del respaldo. Es independiente del formato crudo de Spotify. */

export type ItemKind = 'track' | 'episode' | 'local' | 'unavailable';

export interface PlaylistEntry {
  position: number;
  uri: string | null; // null si no se puede transferir (local / no disponible)
  kind: ItemKind;
  name: string;
  artists: string;
  album: string;
  added_at: string | null;
  reason?: string; // por qué no se puede transferir
}

export type PlaylistRelation = 'owned' | 'collaborative' | 'followed';

export interface PlaylistSnapshot {
  id: string;
  uri: string;
  name: string;
  description: string;
  public: boolean | null;
  collaborative: boolean;
  owner_id: string;
  owner_name: string;
  relation: PlaylistRelation;
  snapshot_id: string;
  total_reported: number;
  /** null cuando Spotify no permite leer el contenido (playlists de terceros). */
  items: PlaylistEntry[] | null;
  items_complete: boolean;
}

export interface SavedTrack {
  uri: string;
  name: string;
  artists: string;
  album: string;
  added_at: string | null;
}
export interface SavedAlbum {
  uri: string;
  name: string;
  artists: string;
  added_at: string | null;
}
export interface FollowedArtist {
  uri: string;
  name: string;
}

export interface InventoryIssue {
  scope: 'playlist' | 'saved_tracks' | 'saved_albums' | 'followed_artists' | 'item';
  id?: string;
  name?: string;
  reason: string;
}

export interface LibrarySnapshot {
  format: 'spotify-transfer-backup';
  version: 1;
  created_at: string;
  source: { id: string; display_name: string };
  playlists: PlaylistSnapshot[];
  saved_tracks: SavedTrack[];
  saved_albums: SavedAlbum[];
  followed_artists: FollowedArtist[];
  issues: InventoryIssue[];
  completeness: {
    saved_tracks: { expected: number; got: number };
    saved_albums: { expected: number; got: number };
    followed_artists: { expected: number; got: number };
    playlists: { expected: number; got: number };
  };
}
