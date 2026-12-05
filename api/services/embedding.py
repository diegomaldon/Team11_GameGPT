"""EmbeddingService — turns text into a vector.

SysML block: Embedding. Runs a local Hugging Face sentence-transformers model
(all-MiniLM-L6-v2, 384-dim) — free, offline, no API key. If the library isn't
installed (or `use_stub`/`EMBEDDING_STUB=1`), it falls back to a deterministic
hashed vector so tests and the pipeline still run without torch.

The model is loaded lazily and cached on the class so the ~90 MB weights load
once per process, not per request.

`embed_documents` is the batch job's path (TM11-39): it never falls back to the
stub, and reports each document's token count.
"""

from __future__ import annotations

import asyncio
import hashlib
import math
import os
import threading
from dataclasses import dataclass

from api.config import get_settings

EMBEDDING_DIM = 384  # all-MiniLM-L6-v2

# Recorded as the model of stub vectors, so they can't pass for real ones.
STUB_MODEL_NAME = "stub/sha256-hash"

_UNSET = object()


def hashed_embedding(text: str, dim: int = EMBEDDING_DIM) -> list[float]:
    """Deterministic, L2-normalized pseudo-embedding derived from `text`.

    Dependency-free so the pipeline (and re-seeding) is stable and reproducible
    when the real model is unavailable. Same text always yields the same vector.
    """
    vec: list[float] = []
    counter = 0
    while len(vec) < dim:
        digest = hashlib.sha256(f"{text}#{counter}".encode("utf-8")).digest()
        for j in range(0, 32, 8):
            if len(vec) >= dim:
                break
            n = int.from_bytes(digest[j:j + 8], "big")
            vec.append((n / 2**64) * 2.0 - 1.0)
        counter += 1

    norm = math.sqrt(sum(x * x for x in vec))
    if norm == 0.0:
        uniform = 1.0 / math.sqrt(dim)
        return [uniform] * dim
    return [x / norm for x in vec]


class EmbeddingModelError(RuntimeError):
    """The model can't be loaded: library missing or weights unavailable.

    Retrying won't help, so the batch job stops instead (TM11-39).
    """


@dataclass(frozen=True)
class EmbeddedText:
    """One document's vector, and what the batch job logs about it."""

    vector: list[float]
    token_count: int
    is_truncated: bool  # longer than the model reads, so the end was ignored


class EmbeddingService:
    # Cache the loaded SentenceTransformer across instances in this process.
    _shared_model = None  # type: ignore[var-annotated]
    # One load at a time. Startup warms the model in the background, and a search that
    # arrives before that finishes must wait for it, not start a second load: on a small
    # instance that doubles the time and the memory.
    _load_lock = threading.Lock()

    def __init__(self, model=_UNSET, *, use_stub: bool | None = None) -> None:
        settings = get_settings()
        self._model_name = settings.embedding_model if model is _UNSET else model
        if use_stub is None:
            use_stub = os.environ.get("EMBEDDING_STUB") == "1"
        self._force_stub = bool(use_stub)

    @property
    def offline(self) -> bool:
        """True when the deterministic stub is used instead of the real model."""
        return self._force_stub

    @property
    def model_name(self) -> str:
        """The model whose vectors embed_documents returns."""
        return STUB_MODEL_NAME if self._force_stub else self._model_name

    def _load(self):
        if EmbeddingService._shared_model is None:
            with EmbeddingService._load_lock:
                if EmbeddingService._shared_model is None:  # another thread may have loaded it
                    from sentence_transformers import SentenceTransformer

                    EmbeddingService._shared_model = SentenceTransformer(self._model_name)
        return EmbeddingService._shared_model

    def _encode(self, texts: list[str]) -> list[list[float]]:
        model = self._load()
        arr = model.encode(
            texts, normalize_embeddings=True, convert_to_numpy=True, show_progress_bar=False
        )
        return arr.tolist()

    async def embed_query(self, text: str) -> list[float]:
        """Embed a single query string into a length-384 vector."""
        result = await self.embed_texts([text])
        return result[0]

    async def embed_texts(self, texts: list[str]) -> list[list[float]]:
        """Embed a batch of documents. Order-preserving."""
        if not texts:
            return []
        if self._force_stub:
            return [hashed_embedding(t) for t in texts]
        try:
            # encode() is CPU-bound; keep it off the event loop.
            return await asyncio.to_thread(self._encode, texts)
        except Exception:
            # sentence-transformers/torch unavailable or load failed → stub.
            return [hashed_embedding(t) for t in texts]

    async def embed_documents(self, texts: list[str]) -> list[EmbeddedText]:
        """Embed a batch for storage. Order-preserving.

        Unlike embed_texts, a model failure raises instead of returning stub
        vectors, so a batch job can retry rather than store fake vectors.
        """
        if not texts:
            return []
        if self._force_stub:
            return [EmbeddedText(hashed_embedding(t), len(t.split()), False) for t in texts]
        return await asyncio.to_thread(self._encode_documents, texts)

    def _encode_documents(self, texts: list[str]) -> list[EmbeddedText]:
        try:
            model = self._load()
        except Exception as exc:
            raise EmbeddingModelError(f"could not load {self._model_name}") from exc
        vectors = self._encode(texts)
        # verbose=False: counting a long text is fine; encode() truncates it.
        token_ids = model.tokenizer(texts, verbose=False)["input_ids"]
        token_counts = [len(ids) for ids in token_ids]
        return [
            EmbeddedText(vector, count, count > model.max_seq_length)
            for vector, count in zip(vectors, token_counts)
        ]
