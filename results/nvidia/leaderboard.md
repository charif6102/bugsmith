# Bugsmith leaderboard

| Rank | Agent | Resolved | Rate | Hidden tests passed | Self-check precision | Avg steps | Cost | Cost / fix |
|---:|---|---:|---:|---:|---:|---:|---:|---:|
| 1 | `nim:mistralai/mistral-large-4-1t-a52b` | 12/13 | **92.3%** | 99.0% | 92.3% | 10.3 | $0.0000 | $0.0000 |
| 2 | `nim:nvidia/nemotron-3-ultra-550b-a55b [team]` | 10/15 | **66.7%** | 96.4% | 66.7% | 36.1 | $0.0000 | $0.0000 |
| 3 | `nim:nvidia/nemotron-3-ultra-550b-a55b` | 10/15 | **66.7%** | 95.5% | 64.3% | 17.9 | $0.0000 | $0.0000 |

| Task | `nim:mistralai/mistral-large-4-1t-a52b` | `nim:nvidia/nemotron-3-ultra-550b-a55b [team]` | `nim:nvidia/nemotron-3-ultra-550b-a55b` |
|---|---:|---:|---:|
| async_gather | ✅ 9/9 | ✅ 9/9 | ✅ 9/9 |
| business_days | ✅ 8/8 | ✅ 8/8 | 🟡 7/8 |
| config_layers | ✅ 9/9 | 🟡 8/9 | 🟡 8/9 |
| csv_quoting | ✅ 8/8 | 🟡 7/8 | ✅ 8/8 |
| dependency_cycles | ✅ 9/9 | 💥 9/9 | 🟡 8/9 |
| eventbus_once | ✅ 6/6 | ✅ 6/6 | 🟡 5/6 |
| json_pointer | ✅ 8/8 | ✅ 8/8 | ✅ 8/8 |
| lru_cache_recency | ✅ 6/6 | ✅ 6/6 | ✅ 6/6 |
| money_split | 🟡 4/5 | 🟡 4/5 | 🟡 4/5 |
| retry_backoff | ✅ 7/7 | ✅ 7/7 | ✅ 7/7 |
| semver_ordering | ✅ 7/7 | ✅ 7/7 | ✅ 7/7 |
| token_bucket | ✅ 8/8 | ✅ 8/8 | ✅ 8/8 |
| url_router | ✅ 8/8 | ✅ 8/8 | ✅ 8/8 |
| markdown_toc | - | ✅ 7/7 | ✅ 7/7 |
| meeting_rooms | - | 🟡 6/7 | ✅ 7/7 |

✅ resolved · 🟡 partial fix · ❌ wrong fix · 💥 broke existing tests · ➖ no change · ⚠️ API error. Cells show hidden tests passed.
