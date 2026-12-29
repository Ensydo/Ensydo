# A branch runs the tests its changes reach; what goes to main runs everything

- **CI started by hand on a branch checks what the branch's whole diff can break**, as a pull request does. `full` still asks for everything. **Why:** the runners are shared by many agents and are the bottleneck, and most of a full run is tests the change can't reach.
- **Everything still runs in full before it reaches main:** a run on `main`, `next` or a branch named as a batch or a landing is full whatever its inputs say, and so are the nightlies. **Why:** the selection can miss a test (its coverage map is a night old), and a batch is where changes first meet each other. The name decides, so nobody has to remember a switch.
- **`next` still only skips its run for a full run of the same commit** ([decision](next-trusts-a-full-run-of-the-same-commit.md)); a run of the matching tests doesn't count. **Why:** it isn't a superset of `next`'s own run.
