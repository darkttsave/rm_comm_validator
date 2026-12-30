"""Serial frame extraction from byte stream."""

from typing import Callable, List, Optional


class SerialFramer:
    """
    Extract fixed-length frames from serial byte stream.

    Handles:
    - Partial frames (header or payload split across reads)
    - Multiple frames in one read
    - Noise before valid header
    - Header spanning two reads
    - Single-byte headers (e.g. RoboMaster 0xA5) with an optional frame
      validator that drives byte-wise resynchronization

    When ``frame_validator`` is provided, a complete candidate frame is only
    emitted if ``frame_validator(frame)`` returns True. Rejected candidates
    are counted (and optionally reported through ``on_reject``), then only one
    byte is dropped so the next header byte can be searched for. This keeps
    resynchronization correct when a genuine frame header appears after a false
    header inside noise, and also copes with 0xA5 bytes inside a payload.
    """

    def __init__(
        self,
        header: bytes,
        frame_length: int,
        frame_validator: Optional[Callable[[bytes], bool]] = None,
        on_reject: Optional[Callable[[bytes], None]] = None
    ):
        """
        Initialize framer.

        Args:
            header: Frame header bytes (e.g., b'SP' or b'\xA5')
            frame_length: Total frame length including header
            frame_validator: Optional predicate that accepts a complete
                candidate frame; rejected candidates trigger resync
            on_reject: Optional callback invoked with every rejected
                candidate frame (raw bytes)
        """
        if len(header) == 0:
            raise ValueError("Header cannot be empty")
        if frame_length < len(header):
            raise ValueError("Frame length must be >= header length")

        self.header = header
        self.header_len = len(header)
        self.frame_length = frame_length
        self.frame_validator = frame_validator
        self.on_reject = on_reject
        self.buffer = bytearray()
        self.rejected_frames = 0

    def feed(self, data: bytes) -> List[bytes]:
        """
        Feed new data to framer.

        Args:
            data: New bytes from serial port

        Returns:
            List of complete frames extracted (may be empty)
        """
        if not data:
            return []

        # Append to internal buffer
        self.buffer.extend(data)

        frames = []

        while True:
            # Need at least header_len bytes to search for header
            if len(self.buffer) < self.header_len:
                break

            # Find header
            header_pos = self.buffer.find(self.header)

            if header_pos == -1:
                # No header found. Keep last (header_len - 1) bytes in case
                # header is split across reads; for a 1-byte header nothing
                # needs to be kept (buffer[-0:] would keep everything!).
                keep = self.header_len - 1
                if keep > 0:
                    self.buffer = self.buffer[-keep:]
                else:
                    self.buffer.clear()
                break

            # Discard bytes before header
            if header_pos > 0:
                self.buffer = self.buffer[header_pos:]

            # Check if we have a complete frame
            if len(self.buffer) < self.frame_length:
                # Incomplete frame, wait for more data
                break

            # Extract complete frame
            frame = bytes(self.buffer[:self.frame_length])

            if self.frame_validator is not None and not self.frame_validator(frame):
                # Invalid candidate: drop one byte and resynchronize from the
                # next header byte instead of skipping a full frame length.
                self.rejected_frames += 1
                if self.on_reject is not None:
                    self.on_reject(frame)
                del self.buffer[0]
                continue

            frames.append(frame)

            # Remove frame from buffer
            self.buffer = self.buffer[self.frame_length:]

        return frames

    def reset(self):
        """Clear internal buffer."""
        self.buffer.clear()
