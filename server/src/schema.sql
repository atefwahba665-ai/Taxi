CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner','employee','driver','rider')),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  approved BOOLEAN NOT NULL DEFAULT TRUE,
  national_id TEXT,
  photo_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS vehicles (
  id UUID PRIMARY KEY,
  type TEXT NOT NULL,
  model TEXT NOT NULL,
  plate TEXT UNIQUE,
  max_passengers INTEGER NOT NULL CHECK (max_passengers > 0),
  baggage_capacity INTEGER NOT NULL DEFAULT 0,
  start_price NUMERIC(12,2) NOT NULL,
  km_price NUMERIC(12,2) NOT NULL,
  extra_fees NUMERIC(12,2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'available',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS trips (
  id UUID PRIMARY KEY,
  trip_number TEXT UNIQUE NOT NULL,
  rider_id UUID REFERENCES users(id),
  rider_name TEXT NOT NULL,
  rider_phone TEXT NOT NULL,
  pickup TEXT NOT NULL,
  pickup_lat DOUBLE PRECISION,
  pickup_lng DOUBLE PRECISION,
  destination TEXT NOT NULL,
  destination_lat DOUBLE PRECISION,
  destination_lng DOUBLE PRECISION,
  passengers INTEGER NOT NULL CHECK (passengers > 0),
  bag_count INTEGER NOT NULL DEFAULT 0,
  bag_type TEXT NOT NULL CHECK (bag_type IN ('small','medium','large')),
  vehicle_type TEXT NOT NULL,
  vehicle_id UUID REFERENCES vehicles(id),
  driver_id UUID REFERENCES users(id),
  employee_id UUID REFERENCES users(id),
  distance_km NUMERIC(12,3) NOT NULL,
  fare NUMERIC(12,2) NOT NULL,
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash','orange')),
  status TEXT NOT NULL,
  return_trip BOOLEAN NOT NULL DEFAULT FALSE,
  hold_minutes INTEGER NOT NULL DEFAULT 0,
  waiting_minutes INTEGER NOT NULL DEFAULT 0,
  waiting_fee NUMERIC(12,2) NOT NULL DEFAULT 0,
  idempotency_key TEXT UNIQUE,
  started_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS trip_events (
  id UUID PRIMARY KEY,
  trip_id UUID NOT NULL REFERENCES trips(id),
  actor_id UUID REFERENCES users(id),
  event_type TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY,
  trip_id UUID NOT NULL REFERENCES trips(id),
  method TEXT NOT NULL CHECK (method IN ('cash','orange')),
  amount NUMERIC(12,2) NOT NULL,
  reference TEXT UNIQUE,
  receipt_url TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending','confirmed','rejected')),
  confirmed_by UUID REFERENCES users(id),
  confirmed_at TIMESTAMPTZ,
  idempotency_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS wallet_entries (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id),
  trip_id UUID REFERENCES trips(id),
  kind TEXT NOT NULL,
  amount NUMERIC(12,2) NOT NULL,
  balance_after NUMERIC(12,2) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS driver_schedules (
  id UUID PRIMARY KEY,
  driver_id UUID NOT NULL REFERENCES users(id),
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  on_leave BOOLEAN NOT NULL DEFAULT FALSE
);
