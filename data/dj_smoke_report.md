# DJ Mode Smoke Test Report

Generated: 2026-05-12 21:18:22

## 1. Backfill coverage

- good (BPM extracted): **1004**
- pending (still NULL): 128
- failed (bpm=-1): 10
- coverage: **87.9%**


## 2. Rank server state

- reload: `{'status': 'ok', 'message': 'loaded profile + 1142 tracks'}`
- health: `{'status': 'ok', 'profile_loaded': True, 'sample_count': 1297, 'tracks_loaded': 1142, 'profile_updated_at': 1778572186476, 'loaded_at': 1778589146430, 'recency_window_ms': 259200000, 'recency_discount': 0.7}`


## 3. Direct /rank DJ test

- prev_song_id: `2600672835`
- candidates: 30 backfilled tracks
- ranked back: 30
- DJ-transition rows: 0
- all DJ (gates working): False
- fallback to Listen: True
- sample first 3 rows: `[{'song_id': '2658419673', 'score': 0.84867, 'cosine': 0.84867, 'recent': False}, {'song_id': '2672045662', 'score': 0.838236, 'cosine': 0.838236, 'recent': False}, {'song_id': '2712492143', 'score': 0.837674, 'cosine': 0.837674, 'recent': False}]`


## 4. Mode set

- POST /api/prefs/mode value='dj': `{'ok': True}`


## 5. Live autoplay

FAILED — chat handler returned nothing.

## 6. Final DB state

- good: 1004, pending: 120, failed: 18
- mode left at: **dj** (so you can hear it on return)


