# People delete their own data, and a PT keeps their own notes for 30 days

A client can delete their account without asking anyone, even during a complaint. Their sign-in and check-ins go at once. The PT's own plan and notes stay for them to read for 30 days, then go too. We considered letting a PT pause it, but then a PT could stop a client leaving. The cost is that a PT who hasn't saved the check-ins loses them, so the app tells PTs to save a copy as soon as there is an injury or complaint.

A PT saves two files, not one, so check-ins can be deleted later without losing the PT's own record. The check-ins file is only offered while the client agrees to the current wording. Bridgeway can't take a saved file back, so it records each save, shows the client, and tells the PT to delete check-ins when a client withdraws or leaves.

A daily job deletes what is past its time. The limits are in `src/domain/retention.ts`, and the privacy page repeats them. Proof of consent is moved to its own table before an account goes. All of this waits for a solicitor to confirm it.
