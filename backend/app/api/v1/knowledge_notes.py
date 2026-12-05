"""Server-to-server KB personal notes gateway authenticated by verified KB OIDC tokens."""
# ruff: noqa: B008

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.api.v1 import knowledge_ai, notes
from app.db.session import get_db

router = APIRouter(prefix="/integration/knowledge/notes", tags=["knowledge-notes"])


@router.get("")
def listing(
    db: Session = Depends(get_db),
    claims: dict = Depends(knowledge_ai.identity),
    search: str = Query(default="", max_length=200),
    source_app: notes.Source | None = None,
    trashed: bool = False,
    offset: int = Query(default=0, ge=0),
):
    return notes.listing(
        db=db,
        claims=claims,
        search=search,
        source_app=source_app,
        trashed=trashed,
        offset=offset,
    )


@router.get("/counts")
def counts(
    db: Session = Depends(get_db),
    claims: dict = Depends(knowledge_ai.identity),
):
    return notes.counts(db=db, claims=claims)


@router.get("/{note_id}")
def detail(
    note_id: str,
    db: Session = Depends(get_db),
    claims: dict = Depends(knowledge_ai.identity),
):
    return notes.detail(note_id=note_id, db=db, claims=claims)


@router.post("", status_code=201)
def create(
    payload: notes.NoteCreate,
    db: Session = Depends(get_db),
    claims: dict = Depends(knowledge_ai.identity),
):
    return notes.create(payload=payload, db=db, claims=claims)


@router.put("/{note_id}")
def save(
    note_id: str,
    payload: notes.NoteSave,
    db: Session = Depends(get_db),
    claims: dict = Depends(knowledge_ai.identity),
):
    return notes.save(note_id=note_id, payload=payload, db=db, claims=claims)


@router.post("/{note_id}/trash")
def trash(
    note_id: str,
    payload: notes.NoteRevision,
    db: Session = Depends(get_db),
    claims: dict = Depends(knowledge_ai.identity),
):
    return notes.trash(note_id=note_id, payload=payload, db=db, claims=claims)


@router.post("/{note_id}/restore")
def restore(
    note_id: str,
    payload: notes.NoteRevision,
    db: Session = Depends(get_db),
    claims: dict = Depends(knowledge_ai.identity),
):
    return notes.restore(note_id=note_id, payload=payload, db=db, claims=claims)


@router.post("/{note_id}/purge", status_code=204)
def purge(
    note_id: str,
    payload: notes.NoteRevision,
    db: Session = Depends(get_db),
    claims: dict = Depends(knowledge_ai.identity),
):
    return notes.purge(note_id=note_id, payload=payload, db=db, claims=claims)


@router.post("/{note_id}/wisdom")
def share(
    note_id: str,
    payload: notes.NoteShare,
    db: Session = Depends(get_db),
    claims: dict = Depends(knowledge_ai.identity),
):
    return notes.share(note_id=note_id, payload=payload, db=db, claims=claims)
