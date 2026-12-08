// The parts of /api/state the new UI reads so far. Pages add fields here as they are ported.
export type Agent = {
  id: string;
  name: string;
  provider?: string;
  model?: string;
  kind?: string;
  status?: { state?: string; label?: string };
  avatar?: string;
  purpose?: string;
  device?: string;
  remote?: boolean;
  shadowOf?: string;
};

export type Run = {
  id: string;
  state: string;
  specialistId?: string;
  title?: string;
  createdAt?: string;
};

export type Snapshot = {
  computer?: { id?: string; name?: string };
  mainAgent?: Agent;
  specialists?: Agent[];
  runs?: Run[];
  tasks?: { id: string; title: string; status?: string }[];
  interactions?: { id: string; status?: string; kind?: string }[];
  account?: { email?: string; role?: string };
  code?: string;
};
