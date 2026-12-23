# August

## (08-18-26) On plotting data
I read a bit about Serial Studio. It is an awesome software for our purpose. 
It runs a server that listens to TCP port 7777 and we can send lots of commands
through it. What interests me the most is the io.writeData command. We can
basically have full two-way communication with the microcontroller. This is
very convenient because it would allow us to run an experiment multiple times 
(or run multiple experiments) without needing to reset the microcontroller.

We now need to design the packet structure. Right now I can see 2 options, let's
consider only the 9 values from the IMU

1 - JSON Format  
{  
    acc:    [ [3] [3] [3] ...],  
    gyro:   [ [3] [3] [3] ...],  
    mag:    [ [3] [3] [3] ...],  
}  

2 - Array of 9-dimensional vectores  
{  
    Data: [ [9], [9], [9]]  
}  

I like option 2 more. The parsing might be a little trickier, but we send
much fewer bytes, specially if we could send raw 4-byte floats instead of 
characters

We also need to define the commands we will send to the microcontroller. So 
here are a few questions:

- Do we want to specify which data to log? If so, how will we tell Serial Studio
the type and the length? Can the packet be of arbitrary length and order? (for 
example, combine arbitrary readings like mag with temperature or gyro and acc)
> [!WARNING] 
> Before getting too crazy with packet formats, research about packet
> parsing in Serial Studio

- What actions do we want the microcontroller to perform besides logging?


I suggest using argtable3 for implementing the terminal in the microcontroller

# September
## (09-09-26) On UART baudrate
The max baudrate of the STM32F407 is 5.25 MBit/s @ 16 bit oversampling (default)
The max baudrate of the ESP32-S3 is 5Mbit/s at the default clock source

# October
## (10-02-26) The Timer bug
1. Check peripheral registers. 
   1. DBG_TIM6_STOP bit in the DBGMCU_APB1_FZ register of the DBGMCU (debug MCU) peripheral
   2. UIE bit in the TIM6_DIER register
   3. UIF bit in the TIM6_SR register
   4. UG bit in the TIM6_EGR register
   5. TIM6_CNT register for the count

# (10-10-26) Towards safety critical code
The following compiler flags have been added
-Wall -Wextra -Wpedantic 
-Wconversion -Wsign-conversion -Wdouble-promotion -Wfloat-equal
-Wswitch-default -Wimplicit-fallthrough
-Wuninitialized -Wundef
-Wdangling-pointer -Wshadow -Wcast-qual -Wcast-align
-Wstrict-prototypes -Wmissing-prototypes -Wmissing-declarations
-Wwrite-strings -Waddress -Wformat
-Wunreachable-code -Wmissing-noreturn


(without newlines for copying)
-Wconversion -Wsign-conversion -Wdouble-promotion -Wfloat-equal -Wswitch-default -Wimplicit-fallthrough -Wuninitialized -Wundef -Wdangling-pointer -Wshadow -Wcast-qual -Wcast-align -Wstrict-prototypes -Wmissing-prototypes -Wmissing-declarations -Wwrite-strings -Waddress -Wformat -Wunreachable-code -Wmissing-noreturn 

# Misc

Trace view command  
dump binary value trace.bin *RecorderDataPtr

## About the IMU
I am having drift even after calibrating the IMU. Possible tests:
Make the delta t fixed
Force all gyro measurements to zero. How does the drift change?
Re-enable each gyro axis one by one. Which one introduces the most drift?

Do the same with the accelerometer and the magnetometer

# Bugs found
This section is just a few notes on strange bugs I found

1. **Inconsistent UART**: 5Mbit/s was too fast for the dupont cables to consistenly carry. Lowered to 500kbit/s
2. **Telecommand only firing once**: Forgot to rearm the info buffer by setting info_buffer_empty to true again
3. **Messages with '\n' characters nit behaving properly**: The newline was used as that end of message marker. Changed it to be a NULL terminator. This required a bit of overhaul. Ultimately, the NULL terminator marks the end of a single message, and the End Of Text character (ETX) now marks the end of the info buffer. changed strchr to memchr to bypass the NULL terminator when looking for the ETX char. In `ringbuff_push`, data_len now includes the NULL terminator of the message
4. **Info messages were "delayed" by one or more after init**: What I mean by this is that calling LOGI for message n will actually print message n-1. This happened because, in the logger task, I forgot to send a notification to itself after the buffer overflow error.
5. **ESP entered a buggy state after STM32 init**: The uart_flush_input was the culprit. It placed the ESP in a state where most packets were read improperly, making telemetry appear all zeros most of the time. Also, errors where an invalid packet type was detected seem to be mostly due to the INFO_CHUNK_RX_TIME_US constant being lower than the real rx time.
6. **Attitude estimation drift with calibrated gyroscope**: I messed up the scale in the Madgwick filter. The magnetometer readings where in miligauss, so mostly in the range [200, 550]. The madgwick filter treats the different sensors (accel, gryro, mag) mostly the same, so (I THINK) a big value in the magnetometer vector completely overpowered the other sensors and made it unable to converge. I normalized the magnetometer vector before feeding the filter and the problem was fixed.
7. **The ESP32 entered a desynchronized state after the STM32 resets**: The problem was the `uart_flush_input` function when handling packet errors. This discarded bytes in an unpredictable manner and cut the packet contents. Removing this function led to sometimes more errors, but the ESP32 entered the de-sync state less frequenctly.  
8. **The ESP32 Parser was a mess**: The ACTUAL problem was that the the parser was really messy and did not have proper error handling. UART FIFO filled pretty quickly
with a single console log, which made `uart_read_bytes` don't give the stream in order. Also, there was a bug in the info pakcet chunk parsing. These triggered the de-sync. I re-implemented the parsing logic by reading all available bytes first and then parsing the received buffer instead of reading the bytes in chunks. Also, I added end markers to every packet so there was a proper way to tell when a packet starts and ends, so that the parser can recover from a de-sync

10. **Sending an image fails**: The problem was that the Websocket queue that `httpd_ws_send_data_async` uses fills quickly and adding a new frame silently fails. For some reason the function does not return an error when this happens. The docuemntation says that the function returns immediately. I assume this is a bug in the ESP IDF! Solution: Enable the option CONFIG_HTTPD_QUEUE_WORK_BLOCKING. TODO: Test if a newer version of the IDF has this bug fixed. For example, 6.0.3 (currently we have 6.0.1) 

## UNSOLVED

9. **The STM32 crashes when a command is sent**: (*NOT SOLVED*) When the IMU is disconnected, the I2C timeouts make 
the control  task take much more time than usual, effectively starving any other lower priority tasks.

