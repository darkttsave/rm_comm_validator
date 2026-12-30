"""CRC algorithms for serial protocols."""


def robomaster_crc8(data: bytes, init: int = 0xFF) -> int:
    """
    RoboMaster / DJI CRC8 algorithm.

    Parameters:
    - init = 0xFF
    - reflected polynomial = 0x8C (reflection of 0x31)
    - no final xor

    Used by the 1-byte header CRC of the RoboMaster 2026 legacy
    custom-controller 0x0302 serial frame (header bytes 0-3).

    Args:
        data: Bytes to calculate CRC over (excluding CRC field itself)
        init: Initial CRC value (default 0xFF)

    Returns:
        CRC8 value as unsigned 8-bit integer
    """
    crc = init & 0xFF

    for byte in data:
        crc ^= byte
        for _ in range(8):
            if crc & 0x0001:
                crc = (crc >> 1) ^ 0x8C
            else:
                crc = crc >> 1

    return crc & 0xFF


def robomaster_crc16(data: bytes, init: int = 0xFFFF) -> int:
    """
    RoboMaster / DJI CRC16 algorithm.

    Parameters:
    - init = 0xFFFF
    - reflected polynomial = 0x8408 (reflection of 0x1021)
    - no final xor

    This is numerically identical to the Tongji CRC16 used elsewhere in the
    project; it is kept as a separate named function so protocol YAMLs can
    state the algorithm they actually follow.

    Args:
        data: Bytes to calculate CRC over (excluding CRC field itself)
        init: Initial CRC value (default 0xFFFF)

    Returns:
        CRC16 value as unsigned 16-bit integer
    """
    crc = init & 0xFFFF

    for byte in data:
        crc ^= byte
        for _ in range(8):
            if crc & 0x0001:
                crc = (crc >> 1) ^ 0x8408
            else:
                crc = crc >> 1

    return crc & 0xFFFF


def tongji_crc16(data: bytes) -> int:
    """
    Tongji CRC16 algorithm.

    Based on Tongji sp_vision_25 tools/crc.cpp implementation.

    Parameters:
    - init = 0xFFFF
    - reflected polynomial = 0x8408
    - no final xor

    Args:
        data: Bytes to calculate CRC over (excluding CRC field itself)

    Returns:
        CRC16 value as unsigned 16-bit integer
    """
    crc = 0xFFFF

    for byte in data:
        crc ^= byte
        for _ in range(8):
            if crc & 0x0001:
                crc = (crc >> 1) ^ 0x8408
            else:
                crc = crc >> 1

    return crc & 0xFFFF
