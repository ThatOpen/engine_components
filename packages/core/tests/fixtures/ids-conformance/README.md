# buildingSMART IDS conformance fixtures

Unmodified test cases from the buildingSMART/IDS development tree at commit `870f9c4e6e8f414e737b4d84ca1aa9b46fc6c8f3` (https://github.com/buildingSMART/IDS/tree/870f9c4e6e8f414e737b4d84ca1aa9b46fc6c8f3/Documentation/ImplementersDocumentation/TestCases). The attribute, classification and partOf cases are in sibling fixture directories. The original CC BY-ND 4.0 license is reproduced in LICENSE.

From the repository root, run `yarn workspace @thatopen/components test:ids-conformance`.
This suite converts IFC files and is separate from the default tests.

The bundled directory has 202 pass/fail pairs. To check all 307, set
`IDS_CONFORMANCE_DIR` to an absolute path to the
`Documentation/ImplementersDocumentation/TestCases` directory in the linked
buildingSMART IDS commit. The filename declares the expected verdict. The suite
checks the verdict before and after an XML export and import. It reports
remaining differences as failing cases while IDS support is being completed.
