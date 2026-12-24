# The grace buffer is worked out from activity, not stored

When a caseload goes over its cap, the start of the 14-day buffer is found by replaying logged annotations and check-ins, not saved by a scheduled job. There is no stored state to drift, and a tier change restarts the buffer through the entitlement's effective date. This only works because activity times are set by the server and archiving a rehab plan cannot be undone; restoring one would rewrite past caseload counts.
