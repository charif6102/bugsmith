# LRUCache evicts recently used items

Our `LRUCache` is supposed to evict the **least recently used** entry when it is full,
but it seems to throw away exactly the item we just used.

```python
c = LRUCache(2)
c.put("a", 1)
c.put("b", 2)
c.get("a")       # "a" is now the most recently used
c.put("c", 3)    # should evict "b"
"a" in c         # expected True, got False
```

Expected behaviour:
- `get` of an existing key counts as a use.
- `put` on an existing key updates the value and also counts as a use.
- When full, inserting a new key evicts the least recently used key.
- `key in cache` must NOT change recency.
- `hits` / `misses` counters must stay correct.
