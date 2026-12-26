---
name: Tests first
stages:
  - id: tests
  - id: build
    noAccess: &a1
      - src/test
    next: [verify]
  - id: verify
    readOnly: *a1
    next:
      - build
---
Follow the project's own instructions. If something is unclear, ask before you start.

## tests
Write tests for what the plan describes. Do not write the code itself.
List under Notes how the code will be called, because the next stage may not be able to read the tests.

## build
Write the code the plan describes. Tests already exist and may be out of reach; do not write replacements.

## verify
Run the tests and compare the code with the plan. Do not fix anything.
List every problem under Notes, so that the build stage can continue from there.
