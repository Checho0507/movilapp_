import assert from "node:assert/strict";
import test from "node:test";

import {
  calculateEconomicalFare,
  calculateStopSurcharge,
  calculateTripMinimumFare,
  MIN_FARE_COP,
  normalizeTripStops,
  resolveAcceptedTripFare,
  resolveTripDestination,
  validateFare,
} from "./trips.js";
import { signToken, verifyToken } from "../lib/auth.js";

test("signToken and verifyToken round-trip valid payloads", () => {
  const token = signToken({ userId: 42, role: "driver" });
  assert.deepEqual(verifyToken(token), { userId: 42, role: "driver" });
});

test("verifyToken rejects malformed payloads", () => {
  assert.throws(() => verifyToken("not-a-jwt"), /jwt|token/i);
});

test("resolveTripDestination keeps explicit destination data and marks pending when destination is missing", () => {
  const explicit = resolveTripDestination({
    originLat: 4.65,
    originLng: -74.1,
    destinationLat: 4.661,
    destinationLng: -74.09,
    destinationAddress: "Carrera 42a #11a09, Estambul",
    originAddress: "Carrera 9 #9a07, Chipre",
  });

  assert.equal(explicit.hasDestination, true);
  assert.equal(explicit.destinationPending, false);
  assert.equal(explicit.finalDestinationAddress, "Carrera 42a #11a09, Estambul");

  const missing = resolveTripDestination({
    originLat: 4.65,
    originLng: -74.1,
    destinationAddress: "",
    originAddress: "Carrera 9 #9a07, Chipre",
  });

  assert.equal(missing.hasDestination, false);
  assert.equal(missing.destinationPending, true);
  assert.equal(missing.finalDestinationAddress, "Carrera 9 #9a07, Chipre");
  assert.equal(missing.finalDestinationLat, 4.65);
  assert.equal(missing.finalDestinationLng, -74.1);
});

test("resolveTripDestination treats same-origin destination as pending but valid fallback", () => {
  const result = resolveTripDestination({
    originLat: 4.65,
    originLng: -74.1,
    destinationLat: 4.65,
    destinationLng: -74.1,
    destinationAddress: "Carrera 9 #9a07, Chipre",
    originAddress: "Carrera 9 #9a07, Chipre",
  });

  assert.equal(result.hasDestination, false);
  assert.equal(result.destinationPending, true);
  assert.equal(result.finalDestinationAddress, "Carrera 9 #9a07, Chipre");
});

test("economical fares keep the floor and round automatic values to thousands", () => {
  assert.equal(calculateEconomicalFare(0), MIN_FARE_COP);
  assert.equal(calculateEconomicalFare(1) % 1000, 0);
  assert.ok(calculateEconomicalFare(10) >= MIN_FARE_COP);
});

test("stop surcharges follow the fixed-fare schedule", () => {
  assert.equal(calculateStopSurcharge(0), 0);
  assert.equal(calculateStopSurcharge(1), 0);
  assert.equal(calculateStopSurcharge(2), 4_000);
  assert.equal(calculateStopSurcharge(3), 6_000);
  assert.equal(calculateStopSurcharge(4), 8_000);
  assert.equal(calculateStopSurcharge(5), 10_000);
  const twoStopMinimum = calculateTripMinimumFare(0, 2);
  assert.equal(twoStopMinimum, MIN_FARE_COP + 4_000);
  assert.throws(() => validateFare(MIN_FARE_COP, twoStopMinimum), /no menor/);
  assert.throws(() => calculateStopSurcharge(6), /entre 0 y 5/);
});

test("trip stops are normalized and limited to five valid Colombian map points", () => {
  assert.deepEqual(normalizeTripStops([{
    lat: "5.053",
    lng: "-75.525",
    address: "  Carrera 42A #11A-09  ",
  }]), [{
    lat: 5.053,
    lng: -75.525,
    address: "Carrera 42A #11A-09",
  }]);
  assert.deepEqual(normalizeTripStops(undefined), []);
  assert.throws(() => normalizeTripStops(Array.from({ length: 6 }, () => ({
    lat: 5,
    lng: -75,
    address: "Parada",
  }))), /máximo 5/);
  assert.throws(() => normalizeTripStops([{ lat: 91, lng: -75, address: "Parada" }]), /no es válida/);
  assert.throws(() => normalizeTripStops([{ lat: "", lng: -75, address: "Parada" }]), /no es válida/);
});

test("negotiated fares require 500-peso increments and cannot go below the minimum", () => {
  assert.equal(validateFare(6500, 5500), 6500);
  assert.throws(() => validateFare(6250, 5500), /múltiplo/);
  assert.throws(() => validateFare(5000, 5500), /no menor/);
});

test("accepting a trip without a destination keeps the final fare unset", () => {
  assert.equal(resolveAcceptedTripFare({
    minimumFare: null,
    destinationPending: true,
    passengerOffer: null,
    driverCounteroffer: null,
  }), null);
});

test("accepting trips without a destination still rejects fare proposals and malformed trips", () => {
  const pendingTrip = {
    minimumFare: null,
    destinationPending: true,
    passengerOffer: null,
    driverCounteroffer: null,
  };

  assert.throws(() => resolveAcceptedTripFare({ ...pendingTrip, fare: 5500 }), /sin destino y tarifa/);
  assert.throws(() => resolveAcceptedTripFare({ ...pendingTrip, destinationPending: false }), /sin destino y tarifa/);
});

test("accepting a priced trip preserves fare selection and validation", () => {
  assert.equal(resolveAcceptedTripFare({
    minimumFare: 5500,
    destinationPending: false,
    passengerOffer: null,
    driverCounteroffer: null,
  }), 5500);
  assert.equal(resolveAcceptedTripFare({
    minimumFare: 5500,
    destinationPending: false,
    passengerOffer: 6000,
    driverCounteroffer: null,
  }), 6000);
  assert.throws(() => resolveAcceptedTripFare({
    minimumFare: 5500,
    destinationPending: false,
    passengerOffer: null,
    driverCounteroffer: null,
    fare: 5000,
  }), /no menor/);
});
