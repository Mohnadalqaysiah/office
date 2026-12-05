"""Every tenant route must commit before answering (Depends(..., scope="function"))."""
import re
from pathlib import Path


def test_tenant_dependency_commits_before_response():
    root = Path(__file__).parent.parent / "app"
    for f in root.rglob("*.py"):
        for m in re.finditer(r"Depends\((tenant_ctx(?:_owner_locked)?)([^)]*)\)", f.read_text()):
            assert 'scope="function"' in m.group(2), f"{f.name}: {m.group(0)} must use scope=\"function\""
