"""A filesystem backend guard for mounted, agent-visible resources.

Deep Agents' ``StoreBackend`` is writable by design.  Skills are application
assets, however: an agent may inspect an enabled skill but must never be able
to alter its instructions or create files that look like another skill.  This
adapter keeps the ordinary read/list/search surface while denying every
mutation at the backend boundary (rather than relying on the system prompt).
"""

from __future__ import annotations

from typing import Any

from deepagents.backends.protocol import (
    BackendProtocol,
    DeleteResult,
    EditResult,
    FileDownloadResponse,
    FileUploadResponse,
    GrepResult,
    GlobResult,
    LsResult,
    ReadResult,
    WriteResult,
)


_READ_ONLY_ERROR = "Permission denied: /skills is a read-only managed directory."


class ReadOnlyBackend(BackendProtocol):
    """Delegate reads to ``backend`` and deny all content mutation."""

    def __init__(self, backend: BackendProtocol, *, label: str = "/skills") -> None:
        self._backend = backend
        self._error = _READ_ONLY_ERROR.replace("/skills", label)

    def ls(self, path: str) -> LsResult:
        return self._backend.ls(path)

    def read(self, file_path: str, offset: int = 0, limit: int = 2000) -> ReadResult:
        return self._backend.read(file_path, offset, limit)

    def grep(
        self,
        pattern: str,
        path: str | None = None,
        glob: str | None = None,
        *,
        max_count: int | None = None,
    ) -> GrepResult:
        return self._backend.grep(pattern, path, glob, max_count=max_count)

    def glob(self, pattern: str, path: str | None = None) -> GlobResult:
        return self._backend.glob(pattern, path)

    def write(self, file_path: str, content: str) -> WriteResult:
        return WriteResult(error=self._error)

    def edit(
        self,
        file_path: str,
        old_string: str,
        new_string: str,
        replace_all: bool = False,
    ) -> EditResult:
        return EditResult(error=self._error)

    def delete(self, file_path: str) -> DeleteResult:
        return DeleteResult(error=self._error)

    def upload_files(self, files: list[tuple[str, bytes]]) -> list[FileUploadResponse]:
        return [FileUploadResponse(path=path, error="permission_denied") for path, _ in files]

    def download_files(self, paths: list[str]) -> list[FileDownloadResponse]:
        return self._backend.download_files(paths)

    def __getattr__(self, name: str) -> Any:
        """Retain optional backend capabilities without widening write access."""
        return getattr(self._backend, name)


__all__ = ["ReadOnlyBackend"]
